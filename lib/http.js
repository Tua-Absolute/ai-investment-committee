// Tiny helpers that work both on Vercel (Node runtime) and in dev-server.js.

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body; // Vercel pre-parses JSON
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

export function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(obj));
}

export function queryParam(req, name) {
  return new URL(req.url, 'http://localhost').searchParams.get(name);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
