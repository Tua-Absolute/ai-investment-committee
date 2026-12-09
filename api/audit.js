// POST /api/audit  { text, data } → { claims: [...], summary: {...}, model, ms }
// Fact-checks one analyst statement against the data packet (Claude, blind).
import { AUDITOR_SYSTEM, AUDIT_TOOL, buildAuditPrompt, summarize } from '../lib/audit.js';
import { callTool } from '../lib/anthropic.js';
import { readJson, sendJson, sleep } from '../lib/http.js';

const DEFAULT_MODEL = 'claude-sonnet-5-5';
const BLIND = /\b(gemini|claude|chatgpt|openai|anthropic|deepmind)\b/gi;

// Demo-mode audit: checks a few figures from the scripted Northwind debate.
function demoClaims(text) {
  const figures = [...new Set(String(text).match(/\d+(?:\.\d+)?%?/g) || [])].slice(0, 6);
  return figures.map((f, i) => ({
    quote: f,
    verdict: i === figures.length - 1 && figures.length > 3 ? 'derived' : 'verified',
    packet_value: 'sample data',
    note: '',
  }));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' });
  let body;
  try {
    body = await readJson(req);
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }
  const { text, data } = body;
  if (!text || typeof text !== 'string' || text.length > 12000) return sendJson(res, 400, { error: 'Missing or oversized statement' });
  if (!data || !data.company) return sendJson(res, 400, { error: 'Missing market data packet' });

  const started = Date.now();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;

  if (!apiKey) {
    await sleep(900);
    const claims = demoClaims(text);
    return sendJson(res, 200, { claims, summary: summarize(claims), model: 'demo', ms: Date.now() - started });
  }

  try {
    const prompt = buildAuditPrompt(data, text.replace(BLIND, '[redacted]'));
    const { input, usage } = await callTool({ apiKey, model, system: AUDITOR_SYSTEM, prompt, tool: AUDIT_TOOL });
    const claims = (Array.isArray(input.claims) ? input.claims : [])
      .filter((c) => c && c.quote && ['verified', 'derived', 'mismatch', 'unsupported'].includes(c.verdict))
      .slice(0, 40)
      .map((c) => ({ quote: String(c.quote).slice(0, 160), verdict: c.verdict, packet_value: String(c.packet_value || '').slice(0, 200), note: String(c.note || '').slice(0, 300) }));
    return sendJson(res, 200, { claims, summary: summarize(claims), model, usage, ms: Date.now() - started });
  } catch (err) {
    return sendJson(res, 502, { error: err.message });
  }
}
