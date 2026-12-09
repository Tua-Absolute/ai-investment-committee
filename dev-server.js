// Local development server: `node dev-server.js` → http://localhost:3000
// Serves /public and routes /api/<name> to api/<name>.js, like Vercel does.
// Reads a .env file if present (no dotenv dependency needed).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

// --- load .env ---
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    try {
      if (url.pathname.startsWith('/api/')) {
        const name = url.pathname.slice(5).replace(/[^a-z0-9-]/gi, '');
        const file = path.join(ROOT, 'api', `${name}.js`);
        if (!fs.existsSync(file)) {
          res.statusCode = 404;
          return res.end('Not found');
        }
        const mod = await import(pathToFileURL(file).href);
        return await mod.default(req, res);
      }
      let file = path.join(ROOT, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
      if (!file.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(file)) {
        res.statusCode = 404;
        return res.end('Not found');
      }
      res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      console.error(err);
      res.statusCode = 500;
      res.end('Server error');
    }
  })
  .listen(PORT, () => {
    console.log(`AI Investment Committee running at http://localhost:${PORT}`);
    console.log(`  Claude:  ${process.env.ANTHROPIC_API_KEY ? 'LIVE (' + (process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5') + ')' : 'DEMO MODE (no ANTHROPIC_API_KEY)'}`);
    console.log(`  Finnhub: ${process.env.FINNHUB_API_KEY ? 'LIVE' : 'DEMO MODE (no FINNHUB_API_KEY)'}`);
  });
