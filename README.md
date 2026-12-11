# Campus Status Board

[![CI](https://github.com/paulsuhani1909/campus-status-board/actions/workflows/ci.yml/badge.svg)](https://github.com/paulsuhani1909/campus-status-board/actions/workflows/ci.yml)

![Campus Status Board](docs/screenshot.png)

Real-time crowd levels for the canteen, library floors and laundry, built from **crowdsourced reports you can't fully trust**. Students report how busy a place is; the board shows a live, color-coded answer to "where should I go right now?".

The interesting part isn't the websockets, it's the data problem: reports go stale, people disagree, and some people troll. So a place's status is never stored. It is *derived* on every read from recent reports, weighted by **how old they are, how reliable the reporter has been, and whether they agree with everyone else**.

## Features

- **"Where should I go?" at the top:** the calmest place in each group (Eat / Study / Laundry), plus a list sorted calmest-first.
- **Live updates** over Socket.IO, fanned out across instances with the Redis adapter.
- **Time decay:** every report loses half its influence after a per-place half-life (10 min for the canteen, 40 for laundry). Places with no fresh reports fade to "stale", then "no data".
- **Trust layer:** outlier damping and a reporter reputation score (details below).
- **"Typical for this time":** "Busier than usual" / "Quieter than usual", learned per weekday-or-weekend and hour.
- **Trends and history:** "Getting busier / quieter" and a 2-hour sparkline, recorded by a background tick.
- **Managed from the browser:** places live in Redis and are added, edited and removed on an admin page (`#/admin`); open boards update live.
- **Two kinds of places:** crowd levels (1–5) and machine counts ("5 of 8 free" for laundry).
- **Abuse resistance:** signed anonymous sessions, per-user cooldown, per-network caps.

## Architecture

```mermaid
flowchart LR
  UI[React UI<br/>Vite] -- REST: POST report --> A1[Node instance 1<br/>Express + Socket.IO]
  UI <-- websocket --> A1
  A1 <--> R[(Redis<br/>sorted sets, hashes,<br/>pub/sub adapter)]
  A2[Node instance 2] <--> R
  UI2[Other clients] <-- websocket --> A2
  A1 -. tick leader lock .- R
```

| Redis key | Type | Purpose |
|---|---|---|
| `places` | hash | id → place definition (name, type, group, half-life, capacity) |
| `reports:{place}` | sorted set (score = timestamp) | raw reports, pruned after 6 half-lives |
| `pending:{place}` | sorted set | reports waiting to be judged for reputation |
| `history:{place}` | sorted set | 2h of snapshots for sparklines and trends |
| `baseline:{place}` | hash | slot (`wd:10`, `we:14`, ...) → running mean, sample count, days seen |
| `reputation` | hash | userId → reputation (0.3 – 2.0, default 1.0) |
| `ratelimit:{user}:{place}` | string + TTL | one report per user per place per cooldown |
| `ipcount:{ip}:{place}`, `sessions:ip:{ip}` | counters + TTL | network-level caps |
| `tick:lock` | string + TTL | only one instance runs the background tick |

## How a status is computed

For each report in the window, its weight is:

```
weight = 0.5^(age / halfLife)  ×  reputation  ×  outlierFactor
level  = Σ(value × weight) / Σ(weight)          (1 = empty … 5 = packed)
confidence = min(1, Σ weight / 3)               (≈ "three fresh reports = fully confident")
```

- **Outlier damping:** a report is compared with the weighted median of the reports made *around the same time* (±10 min). If it is more than 1 level away, it loses weight (`1/(1+excess)`, floored at 0.2), and it needs at least two neighbours to be judged at all. Comparing with neighbours instead of with everyone is deliberate: when a place genuinely goes from quiet to packed, old reports agree with their neighbours and new reports agree with theirs, so nobody honest gets flagged. Only fresh reports (within two half-lives) are judged.
- **Reputation:** five minutes after a report, a tick compares it with what *other* people reported around the same time. Agreement earns +0.05, a clear contradiction costs −0.1, and the score is clamped to 0.3–2.0. It is slow to earn and quick to lose, and it needs at least two other reporters before judging anyone.
- **Trade-off:** damping protects against trolls but slows down real, sudden changes: the first one or two people to report "packed" get damped until others confirm. Decay keeps this short-lived (a genuine shift wins once a few fresh reports agree; see `test/trust.test.js`).
- **Machines:** laundry reports are "how many machines are free", converted to a 1–5 level so every rule above applies unchanged, then converted back to an estimate for display.

## "Typical for this time"

The tick folds every live level into a slot: **weekday or weekend × hour of day** in the campus timezone (`CAMPUS_TZ`), so 48 slots per place. Weekdays are pooled on purpose, because a Tuesday noon looks like a Thursday noon and the board learns in days, not weeks. Each slot keeps an exponentially forgotten running mean (`sum = sum×γ + level`, `n = n×γ + 1`, γ ≈ 1 − 1/2400, about a month of memory), so the baseline follows the semester instead of freezing.

The label stays silent until a slot has at least 3 different days and about half an hour of samples; before that, "typical" would only be today compared with itself. A level more than 0.75 away from the slot's mean reads as busier or quieter. Only the tick leader writes baselines, so there is a single writer and no read-modify-write race.

## Managing places

Places are stored in Redis, not in code. A brand-new deployment is seeded once with five defaults; after that the list is yours (a deleted default stays deleted across restarts). Every instance reads the list from Redis, so an edit made through one is visible to all.

The admin page is at `/#/admin`. It is **switched off unless `ADMIN_TOKEN` is set**:

```bash
ADMIN_TOKEN=pick-a-long-secret npm run dev      # then open http://localhost:5173/#/admin
```

- The token is compared in constant time, and 20 wrong guesses lock an IP out for 10 minutes.
- Place ids are fixed once created (they key all stored data). Deleting a place also deletes its reports, history and baseline.
- Adding, editing or deleting emits a `places-changed` Socket.IO event, so boards that are already open reload their list without a refresh.
- A place is either a **crowd-level** place (users pick 1–5) or a **machine** place (set a capacity and users say how many are free).

## Anonymous identity and abuse limits

There are no accounts. `POST /api/session` returns an HMAC-signed token (`userId.signature`); reports need it as a Bearer token. Minting free identities would defeat a per-user cooldown, so there are also per-IP limits on session creation and on reports per place. Set `TRUST_PROXY=true` behind a reverse proxy so those limits see the real client IP. This is a deliberate trade-off for a campus tool: it raises the cost of abuse without forcing a login. A production version would tie reports to campus SSO.

## Run it

**Everything in Docker:**

```bash
docker compose up --build        # app on http://localhost:3000
docker compose exec app node scripts/seed.js   # optional: fill in two hours of demo data
```

Add `--profile scale` to start a second instance on :3001 and watch reports cross between instances.

**Local development** (needs Node 20+ and Docker for Redis):

```bash
docker compose up -d redis
npm install && npm run web:install
npm run seed                     # optional demo data (includes a troll to watch get damped)
npm run dev                      # API + Socket.IO on :3000
npm run web:dev                  # UI on http://localhost:5173
```

Or build the UI and serve everything from one process: `npm run web:build && npm start`.

Settings are environment variables (see `.env.example`), e.g. `CAMPUS_TZ=Asia/Kolkata npm run dev`. Docker Compose reads a `.env` file automatically; for local runs you can use Node's loader: `node --env-file=.env src/server.js`. Use the **same `CAMPUS_TZ` for the server and for `npm run seed`**, since "typical for this time" is stored per local hour. **Set `SESSION_SECRET` in any real deployment** (`openssl rand -hex 32`).

## API

| Method | Path | Notes |
|---|---|---|
| `POST` | `/api/session` | returns `{ userId, token }` |
| `GET` | `/api/places` | places with their current derived status |
| `GET` | `/api/places/:id/history` | last 2h of snapshots |
| `POST` | `/api/places/:id/reports` | `Authorization: Bearer <token>`, body `{ "value": n }` (1–5, or 0–capacity free machines) |
| `GET` | `/healthz` | liveness |
| `GET` `POST` `PUT` `DELETE` | `/api/admin/places[/:id]` | manage places; `Authorization: Bearer <ADMIN_TOKEN>`, disabled if unset |

Socket.IO: emit `subscribe` with place ids, receive `status` events (an initial snapshot, then every change and every tick). The server emits `places-changed` to everyone when the place list is edited.

## Tests

```bash
npm test
```

- Unit tests: decay math, outlier damping, reputation, settlement rules.
- Integration tests against a real Redis (DB 15, skipped automatically if Redis isn't running): sessions, validation, cooldown, IP caps, machine conversion, websocket snapshots and live updates, the full troll → damped → reputation-penalized flow.

CI runs both on Node 20 and 22 (`.github/workflows/ci.yml`).

## Project layout

```
src/
  app.js        Express + Socket.IO + tick, as a createApp() factory (testable)
  store.js      all Redis access
  decay.js      time-decay status computation (pure)
  trust.js      outlier damping + reputation rules (pure)
  places.js     place validation, defaults, value conversions (pure)
  placesRepo.js place list in Redis (seed, create, update, delete)
  admin.js      /api/admin routes behind ADMIN_TOKEN
  baseline.js   "typical for this time" slots (pure)
scripts/seed.js demo data
web/            React UI (Vite)
test/           unit + integration tests
```

## Ideas for next

- Replace anonymous sessions with campus SSO.
- Push notifications: "tell me when the canteen is quiet".

## License

MIT
