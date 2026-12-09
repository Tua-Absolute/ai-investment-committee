// POST /api/agent  { role, phase, data, transcript, mandate, seating }
// Streams newline-delimited JSON events back to the browser:
//   {"t":"provider","provider":"gemini","model":"...","fallback":null} — who is in this seat
//   {"t":"delta","text":"..."}            — speech as it is generated
//   {"t":"decision","decision":{...}}     — PM's structured decision
//   {"t":"done","usage":{...},"ms":1234}  — token usage + latency
//   {"t":"error","error":"..."}
//
// MULTI-MODEL SEATING: the two analyst seats can be Gemini, GPT or Claude. The Risk
// Officer and Portfolio Manager are always Claude, and they are BLIND to which
// model argued which side — the transcript only ever says "Bull Analyst" /
// "Bear Analyst", never a model name.
import { AGENTS, DECISION_TOOL, buildUserPrompt } from '../lib/agents.js';
import { streamText, callTool } from '../lib/anthropic.js';
import { streamGemini } from '../lib/gemini.js';
import { streamOpenAI } from '../lib/openai.js';
import { demoSpeech, demoDecision } from '../lib/demo.js';
import { readJson, sendJson, sleep } from '../lib/http.js';

const DEFAULT_MODEL = 'claude-sonnet-5-5';
const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const DEFAULT_OPENAI_MODEL = 'gpt-5.6-terra';

export const SEATINGS = {
  'gemini-bull': { bull: 'gemini', bear: 'claude' },
  'gemini-bear': { bull: 'claude', bear: 'gemini' },
  'gpt-gemini': { bull: 'gpt', bear: 'gemini' },
  'gemini-gpt': { bull: 'gemini', bear: 'gpt' },
  'gpt-bull': { bull: 'gpt', bear: 'claude' },
  'gpt-bear': { bull: 'claude', bear: 'gpt' },
  'claude-only': { bull: 'claude', bear: 'claude' },
};

// The PM's decision is model output: occasionally a list field arrives as one
// string (or a number as text). Coerce every field to the shape the memo expects.
function toList(v) {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).filter(Boolean);
  if (typeof v === 'string') {
    const t = v.trim();
    if (t.startsWith('[')) {
      try {
        const j = JSON.parse(t);
        if (Array.isArray(j)) return toList(j);
      } catch {}
    }
    const lines = t.split(/\n+/).map((l) => l.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').trim()).filter(Boolean);
    return lines.length > 1 ? lines : t.split(/;\s+/).map((l) => l.trim()).filter(Boolean);
  }
  if (v && typeof v === 'object') return Object.values(v).map(String);
  return [];
}
const toNum = (v, fallback = null) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};
function normalizeDecision(raw) {
  const d = raw && typeof raw === 'object' ? { ...raw } : {};
  const fixed = [];
  for (const k of ['winning_arguments', 'key_risks', 'would_change_mind']) {
    if (!Array.isArray(d[k])) fixed.push(`${k}:${typeof d[k]}`);
    d[k] = toList(d[k]);
  }
  let sc = d.scorecard;
  if (typeof sc === 'string') {
    fixed.push('scorecard:string');
    try { sc = JSON.parse(sc); } catch { sc = {}; }
  }
  sc = sc && typeof sc === 'object' ? sc : {};
  const clampInt = (v) => { const n = toNum(v); return n == null ? null : Math.min(10, Math.max(1, Math.round(n))); };
  d.scorecard = { bull: clampInt(sc.bull), bear: clampInt(sc.bear), reason: String(sc.reason || '') };
  d.decision = String(d.decision || 'HOLD').toUpperCase().match(/BUY|HOLD|SELL/)?.[0] || 'HOLD';
  d.conviction = clampInt(d.conviction) ?? 5;
  d.position_size_pct = Math.max(0, toNum(d.position_size_pct, 0));
  for (const k of ['time_horizon', 'headline', 'thesis', 'dissent']) d[k] = d[k] == null ? '' : String(d[k]);
  if (fixed.length) console.warn('[pm] normalized decision fields:', fixed.join(', '));
  return d;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' });

  let body;
  try {
    body = await readJson(req);
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }
  const { role, phase, data, transcript = [], mandate = 'balanced', seating = 'gemini-bull' } = body;
  if (!AGENTS[role]) return sendJson(res, 400, { error: `Unknown agent "${role}"` });
  if (!data || !data.company) return sendJson(res, 400, { error: 'Missing market data packet' });

  // Blinding: if a model names itself or another AI in its speech, redact it so
  // no committee member can tell which model argued which side.
  const BLIND = /\b(gemini|claude|chatgpt|openai|anthropic|deepmind)\b/gi;
  const blindTranscript = transcript.map((t) => ({ ...t, text: String(t.text || '').replace(BLIND, '[redacted]') }));

  let prompt;
  try {
    prompt = buildUserPrompt({ role, phase, data, transcript: blindTranscript, mandate });
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }

  res.statusCode = 200;
  res.setHeader('content-type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-accel-buffering', 'no');
  const emit = (obj) => res.write(JSON.stringify(obj) + '\n');

  const apiKey = process.env.ANTHROPIC_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
  const geminiModel = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const openaiKey = process.env.OPENAI_API_KEY;
  const openaiModel = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
  const wanted = (SEATINGS[seating] || SEATINGS['gemini-bull'])[role] || 'claude';
  const started = Date.now();

  try {
    if (!apiKey) {
      // ---- DEMO MODE: replay scripted lines word-by-word ----
      emit({ t: 'provider', provider: wanted, model: 'demo', fallback: null });
      if (role === 'pm') {
        await sleep(1500);
        emit({ t: 'decision', decision: demoDecision() });
      } else {
        for (const word of demoSpeech(role, phase).split(/(\s+)/)) {
          emit({ t: 'delta', text: word });
          await sleep(18);
        }
      }
      emit({ t: 'done', usage: { input_tokens: 0, output_tokens: 0 }, ms: Date.now() - started, model: 'demo', provider: wanted });
      return res.end();
    }

    const system = AGENTS[role].system;

    if (role === 'pm') {
      emit({ t: 'provider', provider: 'claude', model, fallback: null });
      const { input, usage } = await callTool({ apiKey, model, system, prompt, tool: DECISION_TOOL });
      emit({ t: 'decision', decision: normalizeDecision(input) });
      emit({ t: 'done', usage, ms: Date.now() - started, model, provider: 'claude' });
      return res.end();
    }

    // Analyst seats: try Gemini or GPT when the seat calls for it, fall back to Claude.
    const OTHER = {
      gemini: { key: geminiKey, model: geminiModel, stream: streamGemini, envName: 'GEMINI_API_KEY' },
      gpt: { key: openaiKey, model: openaiModel, stream: streamOpenAI, envName: 'OPENAI_API_KEY' },
    };
    let fallback = null;
    const p = OTHER[wanted];
    if (p) {
      if (!p.key) {
        fallback = `No ${p.envName} configured`;
      } else {
        emit({ t: 'provider', provider: wanted, model: p.model, fallback: null });
        let spoke = false;
        try {
          const { usage } = await p.stream({
            apiKey: p.key,
            model: p.model,
            system,
            prompt,
            maxTokens: 4000,
            onText: (text) => {
              spoke = true;
              emit({ t: 'delta', text });
            },
          });
          emit({ t: 'done', usage, ms: Date.now() - started, model: p.model, provider: wanted });
          return res.end();
        } catch (err) {
          if (spoke) throw err; // failed mid-speech: report it rather than restart
          console.warn(`[${wanted}] failed before speaking, Claude takes the seat:`, err.message);
          fallback = err.message;
        }
      }
    }

    emit({ t: 'provider', provider: 'claude', model, fallback });
    const { usage } = await streamText({
      apiKey,
      model,
      system,
      prompt,
      maxTokens: 3000, // headroom: the model may think before it speaks
      onText: (text) => emit({ t: 'delta', text }),
    });
    emit({ t: 'done', usage, ms: Date.now() - started, model, provider: 'claude' });
  } catch (err) {
    emit({ t: 'error', error: err.message });
  }
  res.end();
}
