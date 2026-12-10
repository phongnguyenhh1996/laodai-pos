// Demo gọi món giọng nói: phục vụ index.html và chuyển tiếp request sang Jev (TypeSafe chặn CORS từ trình duyệt).
// Chạy: TYPESAFE_API_KEY=... node demo/voice-order/server.mjs   (hoặc dán key trong giao diện)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const PORT = Number(process.env.PORT ?? 5199);
const HTML = new URL('./index.html', import.meta.url);

createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(await readFile(HTML));
      return;
    }
    if (req.method === 'POST' && req.url === '/jev') {
      const key = req.headers['x-jev-key'] || process.env.TYPESAFE_API_KEY;
      if (!key) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Thiếu key Jev (TYPESAFE_API_KEY hoặc ô key trên giao diện)' }));
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const upstream = await fetch('https://api.typesafe.ai/v1/systemone', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: Buffer.concat(chunks),
      });
      res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
      res.end(Buffer.from(await upstream.arrayBuffer()));
      return;
    }
    res.writeHead(404).end();
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: String(e) }));
  }
}).listen(PORT, () => console.log(`Demo gọi món giọng nói: http://localhost:${PORT}`));
