import { useCallback, useEffect, useState } from "react";
import { io } from "socket.io-client";

const HISTORY_REFRESH_MS = 30_000;

// Anonymous identity: the server signs a token for us; we keep it in localStorage.
let memoryToken = null; // fallback when storage is unavailable
async function ensureToken(force = false) {
  if (!force) {
    try {
      memoryToken = localStorage.getItem("token") ?? memoryToken;
    } catch {}
    if (memoryToken) return memoryToken;
  }
  const r = await fetch("/api/session", { method: "POST" });
  if (!r.ok) throw new Error("could not start a session");
  memoryToken = (await r.json()).token;
  try {
    localStorage.setItem("token", memoryToken);
  } catch {}
  return memoryToken;
}

export function useStatusBoard() {
  const [places, setPlaces] = useState([]);
  const [statuses, setStatuses] = useState({});
  const [history, setHistory] = useState({});
  const [connected, setConnected] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const loadHistory = useCallback(async (ids) => {
    const entries = await Promise.all(
      ids.map(async (id) => {
        try {
          const r = await fetch(`/api/places/${id}/history`);
          return [id, r.ok ? await r.json() : []];
        } catch {
          return [id, []];
        }
      })
    );
    setHistory((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
  }, []);

  useEffect(() => {
    let socket;
    let timer;
    let cancelled = false;
    let ids = [];

    // Loads the place list, their statuses and history. Also runs again whenever an admin
    // adds, edits or removes a place ("places-changed"), so open boards update without a refresh.
    async function loadAll() {
      const list = await (await fetch("/api/places")).json();
      if (cancelled) return;
      ids = list.map((p) => p.id);
      setPlaces(list.map(({ status, ...meta }) => meta));
      setStatuses(Object.fromEntries(list.map((p) => [p.id, p.status])));
      loadHistory(ids);
      if (socket?.connected) socket.emit("subscribe", ids);
    }

    (async () => {
      try {
        await loadAll();
        if (cancelled) return;
        timer = setInterval(() => loadHistory(ids), HISTORY_REFRESH_MS);

        socket = io();
        socket.on("connect", () => {
          setConnected(true);
          socket.emit("subscribe", ids); // also re-sent after every reconnect
        });
        socket.on("disconnect", () => setConnected(false));
        socket.on("status", (s) => setStatuses((prev) => ({ ...prev, [s.placeId]: s })));
        socket.on("places-changed", () => loadAll().catch(() => {}));
      } catch {
        if (!cancelled) setLoadError("Can't reach the server. Is it running on port 3000?");
      }
    })();

    return () => {
      cancelled = true;
      clearInterval(timer);
      socket?.close();
    };
  }, [loadHistory]);

  /** Returns { ok, cooldownSec } on success, { ok:false, error, cooldownSec? } otherwise. */
  const report = useCallback(async (placeId, value) => {
    const send = async (token) =>
      fetch(`/api/places/${placeId}/reports`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ value }),
      });
    try {
      let r = await send(await ensureToken());
      if (r.status === 401) r = await send(await ensureToken(true)); // stale token: get a fresh one once
      const body = await r.json();
      if (r.ok) {
        setStatuses((prev) => ({ ...prev, [placeId]: body.status }));
        return { ok: true, cooldownSec: body.cooldownSec };
      }
      return { ok: false, error: body.error, cooldownSec: body.retryAfterSec };
    } catch {
      return { ok: false, error: "network error" };
    }
  }, []);

  return { places, statuses, history, connected, loadError, report };
}
