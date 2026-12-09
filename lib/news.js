// Multi-source news for the committee's data packet.
//   • Finnhub      — company news (already fetched in lib/finnhub.js)
//   • Marketaux    — 5,000+ outlets, entity-tagged, with a per-article sentiment score
//   • SEC EDGAR    — the company's own official filings (8-K, 10-Q, 10-K…)
// Every candidate is scored for recency and relevance to the company, then the
// best 8 are chosen with source quotas and a per-outlet cap so no single site
// dominates. Any source that fails or isn't configured is simply skipped.

const MAX_ITEMS = 8;
const PER_OUTLET_CAP = 3;
const DAY = 24 * 3600 * 1000;

const timeout = (ms) => AbortSignal.timeout(ms);
const isoDate = (t) => new Date(t).toISOString().slice(0, 10);

// ---------------- Marketaux ----------------
const mxCache = new Map(); // ticker -> { at, items }; survives between warm invocations
const MX_TTL = 30 * 60 * 1000;

async function fetchMarketaux(ticker, key) {
  const hit = mxCache.get(ticker);
  if (hit && Date.now() - hit.at < MX_TTL) return hit.items;
  const items = await fetchMarketauxLive(ticker, key);
  mxCache.set(ticker, { at: Date.now(), items });
  return items;
}

async function fetchMarketauxLive(ticker, key) {
  const url = `https://api.marketaux.com/v1/news/all?symbols=${encodeURIComponent(ticker)}&filter_entities=true&language=en&limit=3&api_token=${encodeURIComponent(key)}`;
  const t0 = Date.now();
  const res = await fetch(url, { signal: timeout(12000) });
  if (!res.ok) throw new Error(`Marketaux ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const j = await res.json();
  console.log(`[news] Marketaux ${ticker}: ${(j.data || []).length} articles in ${Date.now() - t0}ms`);
  return (j.data || []).map((a) => {
    const ent = (a.entities || []).find((e) => String(e.symbol).toUpperCase() === ticker);
    const ts = Date.parse(a.published_at) || Date.now();
    const sentiment = typeof ent?.sentiment_score === 'number' ? Number(ent.sentiment_score.toFixed(2)) : null;
    return {
      date: isoDate(ts),
      ts,
      source: a.source || 'Marketaux',
      provider: 'Marketaux',
      kind: 'news',
      headline: a.title,
      summary: String(a.description || a.snippet || '').slice(0, 280),
      url: a.url,
      sentiment, // -1 (bearish) … +1 (bullish) toward this ticker, per Marketaux
      matchScore: typeof ent?.match_score === 'number' ? ent.match_score : null,
    };
  });
}

// ---------------- SEC EDGAR ----------------
const SEC_FORMS = {
  '8-K': 'Current report (material event)',
  '10-Q': 'Quarterly report',
  '10-K': 'Annual report',
  '20-F': 'Annual report (foreign issuer)',
  '6-K': 'Current report (foreign issuer)',
  'DEF 14A': 'Proxy statement',
  'S-1': 'Registration statement',
  'SC 13D': 'Activist stake (>5%) disclosure',
  'SC 13G': 'Large passive stake (>5%) disclosure',
};
const ITEM_8K = {
  '1.01': 'Material agreement',
  '1.02': 'Agreement terminated',
  '1.05': 'Cybersecurity incident',
  '2.01': 'Acquisition or disposition completed',
  '2.02': 'Earnings results',
  '2.03': 'New debt obligation',
  '2.05': 'Restructuring / exit costs',
  '2.06': 'Material impairment',
  '3.01': 'Delisting notice',
  '4.01': 'Auditor change',
  '4.02': 'Prior financials should not be relied on',
  '5.02': 'Executive or director change',
  '5.07': 'Shareholder vote results',
  '7.01': 'Regulation FD disclosure',
  '8.01': 'Other material event',
};
// 8-K items that usually move a stock get a relevance boost
const KEY_ITEMS = new Set(['1.01', '1.05', '2.01', '2.02', '2.05', '2.06', '3.01', '4.01', '4.02', '5.02']);

let tickerMap = null; // cached between warm invocations
async function cikFor(ticker, ua) {
  if (!tickerMap) {
    const res = await fetch('https://www.sec.gov/files/company_tickers.json', { headers: { 'user-agent': ua }, signal: timeout(8000) });
    if (!res.ok) throw new Error(`SEC ticker map ${res.status}`);
    const j = await res.json();
    tickerMap = new Map(Object.values(j).map((r) => [String(r.ticker).toUpperCase(), r.cik_str]));
  }
  // class shares: BRK.B on Finnhub → BRK-B at the SEC
  return tickerMap.get(ticker) ?? tickerMap.get(ticker.replace('.', '-'));
}

async function fetchSec(ticker, ua) {
  const cik = await cikFor(ticker, ua);
  if (!cik) return [];
  const cik10 = String(cik).padStart(10, '0');
  const res = await fetch(`https://data.sec.gov/submissions/CIK${cik10}.json`, { headers: { 'user-agent': ua }, signal: timeout(8000) });
  if (!res.ok) throw new Error(`SEC submissions ${res.status}`);
  const r = (await res.json()).filings?.recent || {};
  const out = [];
  for (let i = 0; i < (r.form || []).length && out.length < 12; i++) {
    const form = r.form[i];
    if (!SEC_FORMS[form]) continue;
    const ts = Date.parse(r.filingDate[i]);
    if (!ts || Date.now() - ts > 180 * DAY) break; // newest first; stop past 6 months
    const items = String(r.items?.[i] || '').split(',').map((x) => x.trim()).filter(Boolean);
    const itemText = items.map((c) => ITEM_8K[c]).filter(Boolean).join('; ');
    const acc = String(r.accessionNumber[i]).replace(/-/g, '');
    out.push({
      date: r.filingDate[i],
      ts,
      source: `SEC filing · ${form}`,
      provider: 'SEC EDGAR',
      kind: 'filing',
      headline: `${form}: ${itemText || (r.primaryDocDescription?.[i] && r.primaryDocDescription[i] !== form ? r.primaryDocDescription[i] : SEC_FORMS[form])}`,
      summary: `${SEC_FORMS[form]} filed with the SEC on ${r.filingDate[i]}${items.length ? ` (8-K items ${items.join(', ')})` : ''}. Official company disclosure; the text itself is not included here.`,
      url: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc}/${r.primaryDocument[i]}`,
      keyEvent: items.some((c) => KEY_ITEMS.has(c)) || ['10-Q', '10-K', '20-F'].includes(form),
    });
  }
  return out;
}

// ---------------- scoring & mixing ----------------
function mentionsCompany(text, ticker, companyName) {
  const t = String(text || '').toLowerCase();
  const name = String(companyName || '').toLowerCase().replace(/[,.]|\b(inc|corp|corporation|co|ltd|plc|holdings|class [a-z])\b/g, '').trim().split(/\s+/)[0];
  return new RegExp(`\\b${ticker.toLowerCase().replace('.', '\\.')}\\b`).test(t) || (name.length > 2 && t.includes(name));
}

function relevance(item, ticker, companyName) {
  const ageDays = Math.max(0, (Date.now() - item.ts) / DAY);
  // News loses a point per day; official filings stay relevant ~10x longer.
  let score = 10 - (item.kind === 'filing' ? ageDays / 10 : ageDays);
  const inHeadline = mentionsCompany(item.headline, ticker, companyName);
  const inSummary = mentionsCompany(item.summary, ticker, companyName);
  if (item.kind === 'filing') score += item.keyEvent ? 6 : 2; // official disclosures matter even if a bit older
  else if (inHeadline) score += 4; // the story is about this company
  else if (!inSummary) score -= 4; // a roundup that merely tags it (summary-only mentions stay neutral)
  if (item.provider === 'Marketaux' && item.matchScore != null) score += Math.min(3, item.matchScore / 20);
  return score;
}

const norm = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').slice(0, 8).join(' ');

// Start the Marketaux + SEC requests right away, so they run in parallel with Finnhub.
export function startExternalNews(ticker, env = process.env) {
  const ua = env.SEC_CONTACT_EMAIL ? `AI Investment Committee (NDSU class project) ${env.SEC_CONTACT_EMAIL}` : null;
  return Promise.allSettled([
    env.MARKETAUX_API_KEY ? fetchMarketaux(ticker, env.MARKETAUX_API_KEY) : Promise.resolve([]),
    ua ? fetchSec(ticker, ua) : Promise.resolve([]),
  ]);
}

export async function buildNews({ ticker, companyName, finnhubNews = [], external, env = process.env }) {
  const ua = env.SEC_CONTACT_EMAIL ? 'set' : null;
  const [mx, sec] = await (external || startExternalNews(ticker, env));
  const sources = {
    Finnhub: { ok: true, count: finnhubNews.length },
    Marketaux: env.MARKETAUX_API_KEY ? (mx.status === 'fulfilled' ? { ok: true, count: mx.value.length } : { ok: false, error: mx.reason?.message }) : { ok: false, error: 'not configured' },
    'SEC EDGAR': ua ? (sec.status === 'fulfilled' ? { ok: true, count: sec.value.length } : { ok: false, error: sec.reason?.message }) : { ok: false, error: 'not configured (SEC_CONTACT_EMAIL)' },
  };

  const pool = [...finnhubNews, ...(mx.status === 'fulfilled' ? mx.value : []), ...(sec.status === 'fulfilled' ? sec.value : [])]
    .filter((n) => n.headline && n.ts)
    .map((n) => ({ ...n, _score: relevance(n, ticker, companyName) }));

  // de-duplicate the same story syndicated across outlets
  const seen = new Set();
  const unique = pool.sort((a, b) => b._score - a._score).filter((n) => {
    const k = norm(n.headline);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Quotas keep the mix diverse: up to 2 filings and up to 3 Marketaux stories
  // when they're relevant, then fill by score with a per-outlet cap.
  const picked = [];
  const perOutlet = {};
  const take = (n) => {
    const o = n.source.toLowerCase();
    if ((perOutlet[o] || 0) >= PER_OUTLET_CAP || picked.includes(n)) return false;
    perOutlet[o] = (perOutlet[o] || 0) + 1;
    picked.push(n);
    return true;
  };
  unique.filter((n) => n.provider === 'SEC EDGAR' && n._score > 0).slice(0, 2).forEach(take);
  unique.filter((n) => n.provider === 'Marketaux' && (mentionsCompany(`${n.headline} ${n.summary}`, ticker, companyName) || (n.matchScore ?? 0) >= 20)).slice(0, 3).forEach(take);
  for (const n of unique) {
    if (picked.length >= MAX_ITEMS) break;
    take(n);
  }
  // If the outlet cap left empty slots (e.g. only one outlet covers this stock), fill them anyway.
  for (const n of unique) {
    if (picked.length >= MAX_ITEMS) break;
    if (!picked.includes(n) && n._score > -15) picked.push(n);
  }

  const news = picked
    .slice(0, MAX_ITEMS)
    .sort((a, b) => b.ts - a.ts)
    .map(({ _score, ts, matchScore, keyEvent, ...n }) => (n.sentiment == null ? (({ sentiment, ...rest }) => rest)(n) : n));
  return { news, sources };
}
