import { createServer } from "node:http";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import express from "express";
import { Server } from "socket.io";
import { createClient } from "redis";
import { createAdapter } from "@socket.io/redis-adapter";

import { placeMeta, toLevel, validValue, valueRange } from "./places.js";
import { createPlacesRepo } from "./placesRepo.js";
import { mountAdmin } from "./admin.js";
import { createStore } from "./store.js";
import { slotKey } from "./baseline.js";

// ---- anonymous session tokens: `userId.signature` (HMAC-SHA256) ------------------------------
export function signToken(userId, secret) {
  const sig = createHmac("sha256", secret).update(userId).digest("base64url");
  return `${userId}.${sig}`;
}

export function verifyToken(token, secret) {
  const i = token.lastIndexOf(".");
  if (i < 1) return null;
  const userId = token.slice(0, i);
  const given = Buffer.from(token.slice(i + 1));
  const expected = Buffer.from(createHmac("sha256", secret).update(userId).digest("base64url"));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return userId;
}

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

export async function createApp(config) {
  const instanceId = randomUUID().slice(0, 8);

  try {
    slotKey(Date.now(), config.timeZone);
  } catch {
    throw new Error(`Invalid CAMPUS_TZ "${config.timeZone}". Use an IANA name such as Asia/Kolkata or UTC.`);
  }

  // One client for commands (also the adapter's "pub"), one for the adapter's "sub".
  const redis = createClient({ url: config.redisUrl });
  const sub = redis.duplicate();
  redis.on("error", (e) => console.error("[redis]", e.message));
  sub.on("error", (e) => console.error("[redis:sub]", e.message));
  await Promise.all([redis.connect(), sub.connect()]);

  const store = createStore(redis, { timeZone: config.timeZone });
  const repo = createPlacesRepo(redis);
  await repo.seedDefaults(); // first boot only

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy ? 1 : false);
  app.use(express.json({ limit: "2kb" }));
  app.use(express.static(new URL("../web/dist", import.meta.url).pathname));

  const httpServer = createServer(app);
  const io = new Server(httpServer);
  // The adapter IS the pub/sub layer: io.to(room).emit() on any instance
  // reaches clients connected to every other instance.
  io.adapter(createAdapter(redis, sub));

  const room = (placeId) => `place:${placeId}`;

  async function broadcastStatus(place) {
    const status = await store.getStatus(place);
    io.to(room(place.id)).emit("status", status);
    return status;
  }

  // ---- REST -------------------------------------------------------------------------------
  app.get("/healthz", wrap(async (_req, res) => {
    await redis.ping();
    res.json({ ok: true, instance: instanceId });
  }));

  // Hands out a signed anonymous identity. Rate limited per IP so it can't be farmed.
  app.post("/api/session", wrap(async (req, res) => {
    const key = `sessions:ip:${req.ip}`;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 3600);
    if (n > config.sessionsPerIpPerHour) {
      return res.status(429).json({ error: "too many new sessions from this network" });
    }
    const userId = "u_" + randomBytes(9).toString("base64url");
    res.status(201).json({ userId, token: signToken(userId, config.sessionSecret) });
  }));

  app.get("/api/places", wrap(async (_req, res) => {
    const places = await repo.list();
    res.json(await Promise.all(places.map(async (p) => ({ ...placeMeta(p), status: await store.getStatus(p) }))));
  }));

  app.get("/api/places/:id/history", wrap(async (req, res) => {
    const place = await repo.get(req.params.id);
    if (!place) return res.status(404).json({ error: "unknown place" });
    res.json(await store.getHistory(place.id));
  }));

  app.post("/api/places/:id/reports", wrap(async (req, res) => {
    const place = await repo.get(req.params.id);
    if (!place) return res.status(404).json({ error: "unknown place" });

    const token = (req.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const userId = verifyToken(token, config.sessionSecret);
    if (!userId) return res.status(401).json({ error: "missing or invalid session" });

    const value = req.body?.value;
    if (!validValue(place, value)) {
      return res.status(400).json({ error: `value must be an integer ${valueRange(place)}` });
    }

    // 1) per-user cooldown
    const slot = await store.claimSlot(place.id, userId, config.reportCooldownSec);
    if (!slot.ok) {
      res.set("Retry-After", String(slot.retryAfterSec));
      return res.status(429).json({ error: "slow down", retryAfterSec: slot.retryAfterSec });
    }

    // 2) per-network cap, so new anonymous sessions can't be used to stuff the ballot box
    const ipKey = `ipcount:${req.ip}:${place.id}`;
    const n = await redis.incr(ipKey);
    if (n === 1) await redis.expire(ipKey, config.reportCooldownSec);
    if (n > config.ipReportsPerWindow) {
      await store.releaseSlot(place.id, userId);
      const retryAfterSec = Math.max(await redis.ttl(ipKey), 1);
      res.set("Retry-After", String(retryAfterSec));
      return res.status(429).json({ error: "too many reports from this network", retryAfterSec });
    }

    await store.insertReport(place.id, userId, toLevel(place, value));
    const status = await broadcastStatus(place);
    res.status(201).json({ status, cooldownSec: config.reportCooldownSec });
  }));

  mountAdmin(app, { config, redis, repo, io, wrap });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error("[error]", err);
    res.status(500).json({ error: "internal error" });
  });

  // ---- Socket.IO: clients subscribe to the places they're looking at ----------------------
  io.on("connection", (socket) => {
    socket.on("subscribe", async (ids) => {
      try {
        const found = await Promise.all((Array.isArray(ids) ? ids : []).map((id) => repo.get(String(id))));
        const wanted = found.filter(Boolean);
        for (const place of wanted) {
          socket.join(room(place.id));
          socket.emit("status", await store.getStatus(place)); // initial snapshot
        }
      } catch (e) {
        console.error("[subscribe]", e.message);
      }
    });
  });

  // ---- Background tick --------------------------------------------------------------------
  // Lets stale places decay toward "unknown" even with no new reports, records sparkline
  // snapshots, and judges old reports for reputation. Every instance runs the timer, but only
  // the one holding the lock does the work.
  async function runTick({ force = false } = {}) {
    if (!force) {
      const got = await redis.set("tick:lock", instanceId, {
        NX: true,
        PX: Math.max(1000, config.tickIntervalMs - 1000),
      });
      if (!got) return false;
    }
    const places = await repo.list();
    const statuses = await Promise.all(places.map(broadcastStatus));
    await Promise.all(statuses.map((st) => store.saveSnapshot(st)));
    await Promise.all(statuses.map((st) => store.recordBaseline(st)));
    await Promise.all(places.map((p) => store.settlePending(p, Date.now(), config.settleAfterMs)));
    return true;
  }

  let timer;
  async function start(port) {
    await new Promise((resolve) => httpServer.listen(port, resolve));
    timer = setInterval(() => runTick().catch((e) => console.error("[tick]", e.message)), config.tickIntervalMs);
    timer.unref();
    return httpServer.address().port;
  }

  async function close() {
    clearInterval(timer);
    await new Promise((resolve) => io.close(() => resolve()));
    await Promise.allSettled([redis.quit(), sub.quit()]);
  }

  return { app, httpServer, io, store, repo, redis, instanceId, runTick, start, close };
}
