// GET /api/keepalive
// Called once a day by a Vercel Cron Job (see vercel.json). It runs a tiny
// read against Supabase so the free-tier project never sits idle long enough
// to be paused (Supabase pauses free projects after ~7 days without activity).
// Read-only and returns no data, so it is safe to leave public.
import { sendJson } from '../lib/http.js';

export default async function handler(req, res) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  if (!url || !key) return sendJson(res, 503, { ok: false, error: 'Supabase is not configured' });
  try {
    const r = await fetch(`${url}/rest/v1/committee_runs?select=id&limit=1`, {
      headers: { apikey: key, authorization: `Bearer ${key}` },
    });
    console.log(`[keepalive] Supabase responded ${r.status}`);
    return sendJson(res, r.ok ? 200 : 502, { ok: r.ok, status: r.status, at: new Date().toISOString() });
  } catch (err) {
    console.warn('[keepalive] ping failed:', err.message);
    return sendJson(res, 502, { ok: false, error: err.message });
  }
}
