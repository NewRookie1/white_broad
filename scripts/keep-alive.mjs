// Local keep-alive loop (the GitHub Action in .github/workflows/keep-alive.yml
// does the same thing without needing this machine to stay on).
// Override the target with RENDER_URL if you deploy the server elsewhere.
const raw = process.env.RENDER_URL || 'https://white-broad.onrender.com';

const base = raw.replace(/\/+$/, '');
const url = base.endsWith('/health') ? base : `${base}/health`;
const everyMs = Number(process.env.PING_INTERVAL_MS || 5 * 60 * 1000);

async function ping() {
  try {
    // A spun-down Render service can take ~50s to wake, so allow for that.
    const res = await fetch(url, { signal: AbortSignal.timeout(70000) });
    console.log(`[${new Date().toISOString()}] ${res.status} ${url}`);
  } catch (err) {
    console.log(`[${new Date().toISOString()}] ping failed: ${err.message}`);
  }
}

console.log(`Pinging ${url} every ${Math.round(everyMs / 60000)} min. Ctrl+C to stop.`);
await ping();
setInterval(ping, everyMs);
