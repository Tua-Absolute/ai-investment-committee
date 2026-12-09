// /api/results
//   POST { ...run summary }  → saves one committee session to Supabase
//   GET                      → returns the most recent sessions (newest first)
// The Supabase key lives only on the server (Vercel env vars); the database's
// row-level security allows inserts and reads, never edits or deletes.
import { readJson, sendJson } from '../lib/http.js';

const TABLE = 'committee_runs';
const SEATINGS = ['gemini-bull', 'gemini-bear', 'claude-only', 'gpt-bull', 'gpt-bear', 'gpt-gemini', 'gemini-gpt'];

const str = (v, max) => (v == null ? null : String(v).slice(0, max));
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

function clean(b) {
  const decision = ['BUY', 'HOLD', 'SELL'].includes(b.decision) ? b.decision : null;
  const ticker = str(b.ticker, 10);
  if (!ticker || !/^[A-Z][A-Z0-9.\-]{0,9}$/.test(ticker) || !decision) return null;
  const bull = int(b.bull_score, 1, 10), bear = int(b.bear_score, 1, 10);
  return {
    ticker,
    company: str(b.company, 200),
    mandate: ['balanced', 'growth', 'value', 'income'].includes(b.mandate) ? b.mandate : null,
    seating: SEATINGS.includes(b.seating) ? b.seating : null,
    decision,
    conviction: int(b.conviction, 1, 10),
    position_pct: num(b.position_pct) != null && b.position_pct >= 0 && b.position_pct <= 100 ? b.position_pct : null,
    price: num(b.price),
    bull_provider: str(b.bull_provider, 20),
    bull_model: str(b.bull_model, 80),
    bull_fallback: !!b.bull_fallback,
    bear_provider: str(b.bear_provider, 20),
    bear_model: str(b.bear_model, 80),
    bear_fallback: !!b.bear_fallback,
    bull_score: bull,
    bear_score: bear,
    winner_side: bull == null || bear == null ? null : bull === bear ? 'tie' : bull > bear ? 'bull' : 'bear',
    bull_claims: int(b.bull_claims, 0, 1000),
    bull_ok: int(b.bull_ok, 0, 1000),
    bear_claims: int(b.bear_claims, 0, 1000),
    bear_ok: int(b.bear_ok, 0, 1000),
    tokens: b.tokens && typeof b.tokens === 'object' ? b.tokens : null,
    data_source: str(b.data_source, 80),
    is_demo: !!b.is_demo,
  };
}

export default async function handler(req, res) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  if (!url || !key) return sendJson(res, 503, { error: 'Results database is not configured (SUPABASE_URL / SUPABASE_KEY).' });
  const headers = { apikey: key, 'content-type': 'application/json' };

  try {
    if (req.method === 'POST') {
      const row = clean(await readJson(req));
      if (!row) return sendJson(res, 400, { error: 'Invalid run summary' });
      const r = await fetch(`${url}/rest/v1/${TABLE}`, { method: 'POST', headers: { ...headers, prefer: 'return=representation' }, body: JSON.stringify(row) });
      if (!r.ok) return sendJson(res, 502, { error: `Database insert failed (${r.status}): ${(await r.text()).slice(0, 200)}` });
      const [saved] = await r.json();
      return sendJson(res, 201, { id: saved?.id, created_at: saved?.created_at });
    }
    if (req.method === 'GET') {
      const r = await fetch(`${url}/rest/v1/${TABLE}?select=*&order=created_at.desc&limit=1000`, { headers });
      if (!r.ok) return sendJson(res, 502, { error: `Database read failed (${r.status})` });
      return sendJson(res, 200, { runs: await r.json() });
    }
    return sendJson(res, 405, { error: 'GET or POST only' });
  } catch (err) {
    return sendJson(res, 502, { error: err.message });
  }
}
