const raw = process.env.RENDER_URL;
if (!raw) {
  console.error('Set RENDER_URL, e.g. set "RENDER_URL=https://your-app.onrender.com"');
  process.exit(1);
}

const base = raw.replace(/\/+$/, '');
const url = `${base}/health`;
const everyMs = Number(process.env.PING_INTERVAL_MS || 5 * 60 * 1000);

async function ping() {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    console.log(`[${new Date().toISOString()}] ${res.status} ${url}`);
  } catch (err) {
    console.log(`[${new Date().toISOString()}] ping failed: ${err.message}`);
  }
}

console.log(`Pinging ${url} every ${Math.round(everyMs / 60000)} min. Ctrl+C to stop.`);
await ping();
setInterval(ping, everyMs);