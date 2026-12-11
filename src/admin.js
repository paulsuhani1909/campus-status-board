import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import { validatePlace } from "./places.js";

const sha = (s) => createHash("sha256").update(s).digest();
const MAX_FAILS = 20; // wrong tokens allowed per IP per window
const FAIL_WINDOW_SEC = 600;

/**
 * Mounts /api/admin/*. The whole API is disabled unless ADMIN_TOKEN is set, and wrong guesses
 * are rate limited per IP.
 */
export function mountAdmin(app, { config, redis, repo, io, wrap }) {
  const router = express.Router();

  router.use(wrap(async (req, res, next) => {
    if (!config.adminToken) {
      return res.status(503).json({ error: "admin is disabled: start the server with ADMIN_TOKEN set" });
    }
    const failKey = `adminfail:${req.ip}`;
    if (Number((await redis.get(failKey)) ?? 0) >= MAX_FAILS) {
      return res.status(429).json({ error: "too many failed attempts, try again later" });
    }
    const given = (req.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!timingSafeEqual(sha(given), sha(config.adminToken))) {
      if ((await redis.incr(failKey)) === 1) await redis.expire(failKey, FAIL_WINDOW_SEC);
      return res.status(401).json({ error: "wrong admin token" });
    }
    next();
  }));

  router.get("/places", wrap(async (_req, res) => {
    res.json(await repo.list());
  }));

  router.post("/places", wrap(async (req, res) => {
    const v = validatePlace(req.body);
    if (!v.ok) return res.status(400).json({ error: "invalid place", errors: v.errors });
    if (!(await repo.create(v.value))) {
      return res.status(409).json({ error: "invalid place", errors: { id: "a place with this id already exists" } });
    }
    io.emit("places-changed");
    res.status(201).json(await repo.get(v.value.id));
  }));

  router.put("/places/:id", wrap(async (req, res) => {
    const v = validatePlace({ ...req.body, id: req.params.id });
    if (!v.ok) return res.status(400).json({ error: "invalid place", errors: v.errors });
    const updated = await repo.update(req.params.id, v.value);
    if (!updated) return res.status(404).json({ error: "unknown place" });
    io.emit("places-changed");
    res.json(updated);
  }));

  router.delete("/places/:id", wrap(async (req, res) => {
    if (!(await repo.remove(req.params.id))) return res.status(404).json({ error: "unknown place" });
    io.emit("places-changed");
    res.status(204).end();
  }));

  app.use("/api/admin", router);
}
