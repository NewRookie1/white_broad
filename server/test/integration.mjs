import WebSocket from 'ws';
import assert from 'node:assert/strict';

const URL = process.env.TEST_WS_URL || 'ws://localhost:3001/ws?room=test-' + Date.now();
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'admin-secret';

function connect(adminToken) {
  const ws = new WebSocket(URL);
  const messages = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  return { ws, messages, wait: (pred, timeout = 2000) => new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const found = messages.find(pred);
      if (found) return resolve(found);
      if (Date.now() - start > timeout) return reject(new Error('timeout'));
      setTimeout(tick, 10);
    };
    tick();
  }) };
}

const a = connect();
const b = connect();
await Promise.all([
  new Promise((r) => a.ws.on('open', r)),
  new Promise((r) => b.ws.on('open', r)),
]);
a.ws.send(JSON.stringify({ type: 'join', user: { name: 'A', color: '#f00' } }));
b.ws.send(JSON.stringify({ type: 'join', user: { name: 'B', color: '#00f' } }));
await Promise.all([
  a.wait((m) => m.type === 'init'),
  b.wait((m) => m.type === 'init'),
]);

const stroke = {
  id: 's1', tool: 'pen', color: '#f00', width: 4,
  points: [{ x: 0, y: 0 }], bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
};
a.ws.send(JSON.stringify({ type: 'stroke:start', stroke }));
await b.wait((m) => m.type === 'stroke:start' && m.stroke.id === 's1');
a.ws.send(JSON.stringify({ type: 'stroke:points', strokeId: 's1', points: [{ x: 10, y: 10 }, { x: 20, y: 20 }] }));
await b.wait((m) => m.type === 'stroke:points' && m.strokeId === 's1');
a.ws.send(JSON.stringify({ type: 'stroke:end', strokeId: 's1' }));
await b.wait((m) => m.type === 'stroke:end' && m.strokeId === 's1');

// non-admin clear must be ignored
b.ws.send(JSON.stringify({ type: 'clear' }));
await new Promise((r) => setTimeout(r, 100));
assert.equal(a.messages.filter((m) => m.type === 'clear').length, 0, 'non-admin clear was accepted');

// admin clear must reach everyone
const c = connect(ADMIN_TOKEN);
await new Promise((r) => c.ws.on('open', r));
c.ws.send(JSON.stringify({ type: 'join', user: { name: 'Admin', color: '#000' }, adminToken: ADMIN_TOKEN }));
const init = await c.wait((m) => m.type === 'init');
assert.equal(init.isAdmin, true);
c.ws.send(JSON.stringify({ type: 'clear' }));
await Promise.all([
  a.wait((m) => m.type === 'clear'),
  b.wait((m) => m.type === 'clear'),
  c.wait((m) => m.type === 'clear'),
]);

a.ws.close(); b.ws.close(); c.ws.close();
console.log('integration test passed');