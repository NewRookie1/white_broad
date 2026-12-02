import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const PORT = process.env.PORT || 3001;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'admin-secret';

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => res.json({ ok: true }));

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const rooms = new Map();
function getRoom(id) {
  if (!rooms.has(id)) rooms.set(id, { strokes: new Map(), order: [], users: new Map() });
  return rooms.get(id);
}

function randomColor() {
  const colors = ['#e6194b','#3cb44b','#ffe119','#4363d8','#f58231','#911eb4','#42d4f4','#f032e6','#bfef45','#fabed4'];
  return colors[Math.floor(Math.random() * colors.length)];
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcastRoom(roomId, msg, exclude) {
  for (const client of wss.clients) {
    if (client.readyState === 1 && client.roomId === roomId && client !== exclude) {
      client.send(JSON.stringify(msg));
    }
  }
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const roomId = url.searchParams.get('room') || 'default';
  ws.roomId = roomId;
  const userId = randomUUID();
  ws.userId = userId;
  const room = getRoom(roomId);
  let user = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'join': {
        const isAdmin = typeof msg.adminToken === 'string' && msg.adminToken === ADMIN_TOKEN;
        user = {
          id: userId,
          name: (msg.user && msg.user.name) ? String(msg.user.name).slice(0, 32) : 'Anon',
          color: (msg.user && msg.user.color) ? msg.user.color : randomColor(),
          admin: isAdmin,
        };
        room.users.set(userId, user);
        send(ws, {
          type: 'init',
          userId,
          isAdmin,
          strokes: room.order.map((id) => room.strokes.get(id)).filter(Boolean),
          users: [...room.users.values()],
        });
        broadcastRoom(roomId, { type: 'user:join', user }, ws);
        break;
      }
      case 'stroke:start': {
        if (!user) return;
        const s = msg.stroke || {};
        const id = s.id || randomUUID();
        const stroke = {
          id,
          userId: user.id,
          tool: s.tool === 'eraser' ? 'eraser' : 'pen',
          color: s.color || user.color,
          width: Math.max(1, Math.min(64, Number(s.width) || 4)),
          points: Array.isArray(s.points) ? s.points : [],
          bbox: s.bbox || null,
        };
        // recompute bbox
        if (stroke.points.length) {
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (const p of stroke.points) {
            if (p.x < minX) minX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.x > maxX) maxX = p.x;
            if (p.y > maxY) maxY = p.y;
          }
          stroke.bbox = { minX, minY, maxX, maxY };
        }
        room.strokes.set(id, stroke);
        room.order.push(id);
        broadcastRoom(roomId, { type: 'stroke:start', stroke }, ws);
        break;
      }
      case 'stroke:points': {
        if (!user) return;
        const st = room.strokes.get(msg.strokeId);
        if (!st) return;
        const pts = Array.isArray(msg.points) ? msg.points : [];
        if (!pts.length) return;
        st.points.push(...pts);
        // update bbox
        if (!st.bbox) st.bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        for (const p of pts) {
          if (p.x < st.bbox.minX) st.bbox.minX = p.x;
          if (p.y < st.bbox.minY) st.bbox.minY = p.y;
          if (p.x > st.bbox.maxX) st.bbox.maxX = p.x;
          if (p.y > st.bbox.maxY) st.bbox.maxY = p.y;
        }
        broadcastRoom(roomId, { type: 'stroke:points', strokeId: msg.strokeId, points: pts }, ws);
        break;
      }
      case 'stroke:end': {
        if (!user) return;
        const st = room.strokes.get(msg.strokeId);
        if (!st) return;
        const pts = Array.isArray(msg.points) ? msg.points : [];
        if (pts.length) {
          st.points.push(...pts);
          if (!st.bbox) st.bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
          for (const p of pts) {
            if (p.x < st.bbox.minX) st.bbox.minX = p.x;
            if (p.y < st.bbox.minY) st.bbox.minY = p.y;
            if (p.x > st.bbox.maxX) st.bbox.maxX = p.x;
            if (p.y > st.bbox.maxY) st.bbox.maxY = p.y;
          }
        }
        broadcastRoom(roomId, { type: 'stroke:end', strokeId: msg.strokeId }, ws);
        break;
      }
      case 'cursor': {
        if (!user) return;
        const x = Number(msg.x); const y = Number(msg.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        broadcastRoom(roomId, { type: 'cursor', userId: user.id, x, y }, ws);
        break;
      }
      case 'clear': {
        if (!user || !user.admin) return;
        room.strokes.clear();
        room.order = [];
        // broadcast to all including sender
        for (const client of wss.clients) {
          if (client.readyState === 1 && client.roomId === roomId) {
            client.send(JSON.stringify({ type: 'clear' }));
          }
        }
        break;
      }
      default:
        break;
    }
  });

  ws.on('close', () => {
    if (user) {
      room.users.delete(userId);
      broadcastRoom(roomId, { type: 'user:leave', userId }, ws);
    }
  });
});

// On Vercel the exported server is mounted by the Express framework; locally we
// bind a port so `npm run dev -w server` keeps working.
if (!process.env.VERCEL) {
  server.listen(PORT, () => {
    console.log(`Whitebroad server listening on http://localhost:${PORT}`);
    console.log(`Admin token: ${ADMIN_TOKEN}`);
  });
}

export default server;