const num = (v, d) => (v === undefined || v === "" ? d : Number(v));

export const config = {
  port: num(process.env.PORT, 3000),
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  // Signs anonymous session tokens. MUST be set in production.
  sessionSecret: process.env.SESSION_SECRET ?? "dev-only-secret-change-me",
  // Enables the admin API (/api/admin/*). Leave unset to keep it switched off.
  adminToken: process.env.ADMIN_TOKEN ?? "",
  // one report per user per place every N seconds
  reportCooldownSec: num(process.env.REPORT_COOLDOWN_SEC, 120),
  // network-level limits so minting new anonymous sessions doesn't bypass the cooldown
  ipReportsPerWindow: num(process.env.IP_REPORTS_PER_WINDOW, 20),
  sessionsPerIpPerHour: num(process.env.SESSIONS_PER_IP_PER_HOUR, 20),
  // "typical for this hour" is computed in this timezone (IANA name), e.g. Asia/Kolkata
  timeZone: process.env.CAMPUS_TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  tickIntervalMs: num(process.env.TICK_MS, 30_000),
  // a report is judged against later consensus after this many minutes
  settleAfterMs: num(process.env.SETTLE_AFTER_MIN, 5) * 60_000,
  // set TRUST_PROXY=true when running behind a reverse proxy / load balancer
  trustProxy: process.env.TRUST_PROXY === "true",
};
