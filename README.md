# Whitebroad

A real-time collaborative whiteboard where everyone can draw at the same time, strokes may overlap, and the board is effectively infinite (pan / zoom).

## Features

- Simultaneous freehand drawing from multiple users with per-user colors and live cursors
- Overlapping strokes are preserved in draw order (no turn-taking)
- Infinite pan / zoom canvas with a spatial hash index + viewport culling so a very large board stays responsive
- Pen and eraser tools, color picker, brush width
- Multiple rooms (`?room=...`)
- **Admin-only "Clear all"** button. Admin access is granted with a token:
  - open `http://localhost:5173/?admin=admin-secret`
  - the token is verified by the server; non-admins cannot clear the board

## Stack

- Client: React + TypeScript + Vite + Canvas 2D
- Server: Node.js + Express + `ws`
- Transport: WebSocket (`/ws`), JSON messages

## Run locally

```bash
npm install
npm run dev
```

- Client: http://localhost:5173
- Server: http://localhost:3001
- Health check: http://localhost:3001/health

Set a custom admin token with `ADMIN_TOKEN=my-secret npm run dev -w server` (on Windows cmd: `set "ADMIN_TOKEN=my-secret" && npm run dev -w server`), then open `?admin=my-secret`.

To build: `npm run build`.

Run the server integration test (server must be running): `npm test -w server`. It verifies stroke streaming, user lists, and that only an admin can clear the board.

## Deploy on Vercel (services)

The repo is configured for Vercel Services in `vercel.json`:

- `client` — Vite frontend at `/`
- `server` — Express + `ws` backend at `/ws` and `/health`

Import the GitHub repo into Vercel and deploy. No `VITE_WS_URL` is needed for this setup because the client connects to the same origin at `/ws`. If you previously set `VITE_WS_URL` in Vercel, remove it so the services routing is used.

Set `ADMIN_TOKEN` in Vercel if you want a custom admin token.

> Vercel keeps each WebSocket connection on one Function instance. The current server stores rooms in memory, so multi-instance deployments need external shared state (for example Redis pub/sub). For a single-instance demo it works as-is.

## Keeping a free Render backend warm (optional)

Render's free web services spin down after ~15 minutes of inactivity. This repo includes `.github/workflows/keep-alive.yml`, which pings `/health` every 10 minutes via GitHub Actions so [white-broad.onrender.com](https://white-broad.onrender.com/) stays awake.

No setup is needed — the workflow defaults to `https://white-broad.onrender.com`. To point it at a different service, set a GitHub repo variable (`Settings` → **Secrets and variables** → **Actions** → **Variables**): `RENDER_URL` = `https://your-app.onrender.com` (no path, no trailing slash). You can also trigger it manually from the Actions tab (**Run workflow**). Alternatively, run the tiny local loop with `npm run keep-alive` (defaults to the same URL; only while your machine stays on).

Notes: GitHub may delay scheduled runs during busy periods, so this is best-effort, not a guarantee. Check Render/GitHub terms before relying on pings for production. For real deployments, use a paid always-on tier or an always-free host.

## Protocol

Client → server: `join`, `stroke:start`, `stroke:points`, `stroke:end`, `cursor`, `clear` (admin only).

Server → client: `init`, `user:join`, `user:leave`, `stroke:start`, `stroke:points`, `stroke:end`, `cursor`, `clear`.

The server is authoritative for stroke storage; clients render optimistically and reconcile via the same message stream.
