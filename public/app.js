// AI Investment Committee — browser-side orchestration.
// Walks through the debate phases, streams each agent's speech live,
// then renders the Portfolio Manager's decision memo.

const AGENTS = {
  bull: { name: 'Avery Lang', title: 'Bull Analyst', initials: 'AL' },
  bear: { name: 'Morgan Reyes', title: 'Bear Analyst', initials: 'MR' },
  risk: { name: 'Dana Okafor', title: 'Chief Risk Officer', initials: 'DO' },
  pm: { name: 'Jordan Pierce', title: 'Portfolio Manager', initials: 'JP' },
};

const PHASES = [
  { id: 'opening', label: 'Opening Statements', speakers: ['bull', 'bear'] },
  { id: 'rebuttal', label: 'Rebuttals', speakers: ['bull', 'bear'] },
  { id: 'risk', label: 'Risk Review', speakers: ['risk'] },
  { id: 'decision', label: 'Decision', speakers: ['pm'] },
];

const MANDATE_LABELS = { balanced: 'Balanced', growth: 'Growth', value: 'Value', income: 'Income' };
const PROVIDER_LABELS = { gemini: 'Gemini', claude: 'Claude', gpt: 'GPT' };
const SEATING_LABELS = {
  'gpt-gemini': 'GPT Bull vs Gemini Bear', 'gemini-gpt': 'Gemini Bull vs GPT Bear',
  'gemini-bull': 'Gemini Bull vs Claude Bear', 'gemini-bear': 'Claude Bull vs Gemini Bear',
  'gpt-bull': 'GPT Bull vs Claude Bear', 'gpt-bear': 'Claude Bull vs GPT Bear',
  'claude-only': 'Claude vs Claude',
};
const SWAP = { 'gpt-gemini': 'gemini-gpt', 'gemini-gpt': 'gpt-gemini', 'gemini-bull': 'gemini-bear', 'gemini-bear': 'gemini-bull', 'gpt-bull': 'gpt-bear', 'gpt-bear': 'gpt-bull' };

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// --- tiny, safe markdown: **bold**, *italic*, "- " bullets, paragraphs ---
function md(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>');
  const out = [];
  let list = null;
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    if (bullet) {
      if (!list) { list = []; }
      list.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (line.trim()) out.push(`<p>${inline(line.replace(/^#+\s*/, ''))}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}

const fmt = {
  money: (n, cur = 'USD') => (n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: cur || 'USD', maximumFractionDigits: 2 })),
  cap: (m) => (m == null ? '—' : m >= 1e6 ? `$${(m / 1e6).toFixed(2)}T` : m >= 1e3 ? `$${(m / 1e3).toFixed(1)}B` : `$${m.toFixed(0)}M`),
  num: (n) => (n == null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 2 })),
};

// ---------------------------------------------------------------------------
let run = null; // state of the current committee session

$('#convene-form').addEventListener('submit', (e) => {
  e.preventDefault();
  convene($('#ticker').value.trim().toUpperCase(), $('#mandate').value, $('#seating').value);
});

// Quick picks: one click fills the ticker and convenes the committee.
document.querySelectorAll('#quickbar button').forEach((b) =>
  b.addEventListener('click', () => {
    if ($('#convene-btn').disabled) return;
    $('#ticker').value = b.dataset.t;
    $('#convene-form').requestSubmit();
  }),
);
const setBusy = (busy) => document.querySelectorAll('#quickbar button').forEach((b) => (b.disabled = busy));

async function convene(ticker, mandate, seating) {
  if (!ticker) return;
  const btn = $('#convene-btn');
  btn.disabled = true;
  setBusy(true);
  btn.textContent = 'In session…';
  $('#error').hidden = true;
  $('#intro').hidden = true;
  $('#memo').hidden = true;
  $('#memo').innerHTML = '';
  $('#feed').innerHTML = '';
  document.querySelectorAll('.step').forEach((s) => s.classList.remove('active', 'done'));

  run = { ticker, mandate, seating, seats: {}, byProvider: {}, audits: { bull: [], bear: [] }, auditJobs: [], saved: null, data: null, transcript: [], decision: null, calls: 0, inTok: 0, outTok: 0, models: new Set(), started: performance.now() };

  try {
    // 1) Shared data packet
    const res = await fetch(`/api/market?ticker=${encodeURIComponent(ticker)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load market data.');
    run.data = data;
    renderCompany(data);

    // 2) The debate
    $('#stepper').hidden = false;
    for (const phase of PHASES) {
      setStep(phase.id);
      if (phase.id === 'decision') {
        await runDecision();
        continue;
      }
      const round = el('div', 'round');
      round.innerHTML = `<h3>${esc(phase.label)}</h3>`;
      const grid = el('div', phase.speakers.length > 1 ? 'pair' : '');
      round.appendChild(grid);
      $('#feed').appendChild(round);
      round.scrollIntoView({ behavior: 'smooth', block: 'start' });

      const snapshot = [...run.transcript]; // same-phase speakers don't see each other
      const results = await Promise.all(phase.speakers.map((role) => runSpeech(role, phase.id, snapshot, grid)));
      phase.speakers.forEach((role, i) => run.transcript.push({ role, phase: phase.id, text: results[i] }));
    }
    setStep(null);
  } catch (err) {
    showError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Convene committee';
    setBusy(false);
  }
}

// id = current phase, or null when the session is finished
function setStep(id) {
  const order = PHASES.map((p) => p.id);
  const cur = id === null ? order.length : order.indexOf(id);
  document.querySelectorAll('.step').forEach((s) => {
    const i = order.indexOf(s.dataset.phase);
    s.classList.toggle('done', i < cur);
    s.classList.toggle('active', i === cur);
  });
}

function showError(msg) {
  const box = $('#error');
  box.textContent = msg;
  box.hidden = false;
}

// --- call /api/agent and consume the NDJSON stream ---
async function callAgent(role, phase, transcript, onDelta, onProvider) {
  const res = await fetch('/api/agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ role, phase, data: run.data, transcript, mandate: run.mandate, seating: run.seating }),
  });
  if (!res.ok || !res.body) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error || `Agent request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const result = { text: '', decision: null, usage: null, ms: 0 };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const evt = JSON.parse(line);
      if (evt.t === 'provider') {
        run.seats[role] = { provider: evt.provider, model: evt.model, fallback: evt.fallback };
        onProvider?.(evt);
      } else if (evt.t === 'delta') { result.text += evt.text; onDelta?.(result.text); }
      else if (evt.t === 'decision') result.decision = evt.decision;
      else if (evt.t === 'done') {
        result.usage = evt.usage; result.ms = evt.ms;
        run.calls += 1;
        run.inTok += evt.usage?.input_tokens || 0;
        run.outTok += evt.usage?.output_tokens || 0;
        run.models.add(evt.model);
        const bp = (run.byProvider[evt.provider || 'claude'] ||= { calls: 0, inTok: 0, outTok: 0 });
        bp.calls += 1;
        bp.inTok += evt.usage?.input_tokens || 0;
        bp.outTok += evt.usage?.output_tokens || 0;
        if (evt.model === 'demo') showDemoBanner();
      } else if (evt.t === 'error') throw new Error(`${AGENTS[role].title}: ${evt.error}`);
    }
  }
  return result;
}

function speechCard(role) {
  const a = AGENTS[role];
  const card = el('article', `speech ${role} thinking`);
  card.innerHTML = `
    <header>
      <div class="avatar">${a.initials}</div>
      <div class="who"><b>${esc(a.name)}</b><span>${esc(a.title)}</span><span class="model-tag"></span></div>
      <div class="meta"></div>
    </header>
    <div class="body"></div>`;
  return card;
}

// Show which model is in this seat (the audience sees it; the judges don't).
function setModelTag(card, evt) {
  const tag = card.querySelector('.model-tag');
  tag.className = `model-tag ${evt.provider}`;
  tag.textContent = PROVIDER_LABELS[evt.provider] || evt.provider;
  tag.title = evt.model || '';
  card.querySelector('.fallback-note')?.remove();
  if (evt.fallback) {
    const note = el('div', 'fallback-note', `The scheduled model was unavailable, so Claude took this seat. (${esc(evt.fallback).slice(0, 160)})`);
    card.querySelector('header').after(note);
  }
}

async function runSpeech(role, phase, transcript, container) {
  const card = speechCard(role);
  container.appendChild(card);
  const body = card.querySelector('.body');
  const r = await callAgent(
    role,
    phase,
    transcript,
    (text) => {
      card.classList.remove('thinking');
      card.classList.add('streaming');
      body.innerHTML = md(text);
    },
    (evt) => setModelTag(card, evt),
  );
  card.classList.remove('thinking', 'streaming');
  body.innerHTML = md(r.text);
  const tok = r.usage?.output_tokens ? ` · ${r.usage.output_tokens} tok` : '';
  card.querySelector('.meta').textContent = `${(r.ms / 1000).toFixed(1)}s${tok}`;
  // The Compliance Officer fact-checks analyst statements in the background,
  // so the debate keeps moving while the audit runs.
  if ((role === 'bull' || role === 'bear') && r.text.trim()) run.auditJobs.push(runAudit(card, role, phase, r.text));
  return r.text;
}

const VERDICT_ICON = { verified: '✓', derived: '≈', mismatch: '✗', unsupported: '⚠' };

async function runAudit(card, role, phase, text) {
  const box = el('div', 'audit pending', '<span class="audit-label">Compliance Officer</span> fact-checking every figure…');
  card.appendChild(box);
  try {
    const res = await fetch('/api/audit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, data: run.data }) });
    const a = await res.json();
    if (!res.ok) throw new Error(a.error || `Audit failed (${res.status})`);
    run.audits[role].push({ phase, ...a });
    if (a.usage) {
      const bp = (run.byProvider.claude ||= { calls: 0, inTok: 0, outTok: 0 });
      bp.calls += 1; bp.inTok += a.usage.input_tokens || 0; bp.outTok += a.usage.output_tokens || 0;
    }
    const { counts, total } = a.summary;
    const flagged = a.claims.filter((c) => c.verdict === 'mismatch' || c.verdict === 'unsupported');
    box.className = 'audit';
    box.innerHTML = `<span class="audit-label">Fact-check</span>
      <span class="pill ok">✓ ${counts.verified} verified</span>
      ${counts.derived ? `<span class="pill ok">≈ ${counts.derived} derived</span>` : ''}
      ${counts.mismatch ? `<span class="pill bad">✗ ${counts.mismatch} wrong</span>` : ''}
      ${counts.unsupported ? `<span class="pill warn">⚠ ${counts.unsupported} unsupported</span>` : ''}
      ${!total ? '<span class="pill">no figures cited</span>' : ''}
      ${total ? `<details><summary>${flagged.length ? `See ${flagged.length} flagged claim${flagged.length > 1 ? 's' : ''}` : 'See all checks'}</summary><ul>${(flagged.length ? flagged : a.claims)
        .map((c) => `<li class="v-${c.verdict}"><b>${VERDICT_ICON[c.verdict]}</b> “${esc(c.quote)}”${c.packet_value ? ` <span class="pv">→ ${esc(c.packet_value)}</span>` : ''}${c.note ? ` <i>${esc(c.note)}</i>` : ''}</li>`)
        .join('')}</ul></details>` : ''}`;
  } catch (err) {
    box.className = 'audit';
    box.innerHTML = `<span class="audit-label">Fact-check</span> unavailable (${esc(err.message).slice(0, 120)})`;
  }
}

// Totals across a seat's opening + rebuttal audits
function auditTotals(role) {
  const t = { total: 0, ok: 0, verified: 0, derived: 0, mismatch: 0, unsupported: 0, flagged: [] };
  for (const a of run.audits[role] || []) {
    t.total += a.summary.total; t.ok += a.summary.ok;
    for (const k of ['verified', 'derived', 'mismatch', 'unsupported']) t[k] += a.summary.counts[k];
    t.flagged.push(...a.claims.filter((c) => c.verdict === 'mismatch' || c.verdict === 'unsupported').map((c) => ({ ...c, phase: a.phase })));
  }
  return t;
}

async function runDecision() {
  const round = el('div', 'round');
  round.innerHTML = '<h3>Decision</h3>';
  const card = speechCard('pm');
  card.querySelector('.body').innerHTML = '';
  round.appendChild(card);
  $('#feed').appendChild(round);
  round.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const r = await callAgent('pm', 'decision', run.transcript, null, (evt) => setModelTag(card, evt));
  if (!r.decision) throw new Error('No decision was returned.');
  run.decision = r.decision;
  card.classList.remove('thinking');
  card.querySelector('.body').innerHTML = md(`**${r.decision.decision} — ${r.decision.headline}**\nFull memo below.`);
  card.querySelector('.meta').textContent = `${(r.ms / 1000).toFixed(1)}s`;
  if (run.auditJobs.length) {
    const wait = el('div', 'audit pending', '<span class="audit-label">Compliance Officer</span> finishing the fact-check…');
    card.appendChild(wait);
    await Promise.allSettled(run.auditJobs);
    wait.remove();
  }
  renderMemo();
  saveRun();
}

// Save a compact summary of this session to the results database.
async function saveRun() {
  const status = $('#save-status');
  const d = run.decision, sc = d.scorecard || {};
  const bt = auditTotals('bull'), rt = auditTotals('bear');
  const body = {
    ticker: run.data.company.ticker || run.ticker, company: run.data.company.name, mandate: run.mandate, seating: run.seating,
    decision: d.decision, conviction: d.conviction, position_pct: d.position_size_pct, price: run.data.quote?.price ?? null,
    bull_provider: run.seats.bull?.provider, bull_model: run.seats.bull?.model, bull_fallback: !!run.seats.bull?.fallback,
    bear_provider: run.seats.bear?.provider, bear_model: run.seats.bear?.model, bear_fallback: !!run.seats.bear?.fallback,
    bull_score: sc.bull, bear_score: sc.bear,
    bull_claims: bt.total, bull_ok: bt.ok, bear_claims: rt.total, bear_ok: rt.ok,
    tokens: run.byProvider, data_source: run.data.source, is_demo: !!run.data.demo || run.models.has('demo'),
  };
  try {
    const res = await fetch('/api/results', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || res.status);
    run.saved = j.id;
    if (status) status.innerHTML = 'Saved to results ✓ <a href="/results.html">View results →</a>';
  } catch (err) {
    if (status) status.textContent = `Not saved to results (${String(err.message || err).slice(0, 80)})`;
  }
}

// --- rendering ---
function showDemoBanner() {
  const b = $('#demo-banner');
  if (!b.hidden) return;
  b.innerHTML = '<b>Demo mode.</b> No API keys are configured, so the committee is replaying a scripted session about a <i>fictional</i> company. Add <code>ANTHROPIC_API_KEY</code> and <code>FINNHUB_API_KEY</code> to go live.';
  b.hidden = false;
}

function renderCompany(d) {
  const c = d.company, q = d.quote, f = d.fundamentals || {};
  if (d.demo) showDemoBanner();
  const dir = (q.change ?? 0) >= 0 ? 'up' : 'down';
  const sign = (q.change ?? 0) >= 0 ? '+' : '';
  const pick = ['P/E (TTM)', 'P/S (TTM)', 'Revenue growth YoY (TTM) %', 'Net margin (TTM) %', 'ROE (TTM) %', 'Debt/Equity (quarterly)', 'Beta', 'Dividend yield %'];
  const chips = [`<span class="chip">Mkt cap<b>${fmt.cap(c.marketCapMillions)}</b></span>`]
    .concat(pick.filter((k) => f[k] != null).map((k) => `<span class="chip">${esc(k.replace(' (TTM)', '').replace(' (quarterly)', ''))}<b>${fmt.num(f[k])}</b></span>`))
    .join('');

  // Where today's price sits inside the 52-week range
  let range = '';
  const lo = f['52-week low'], hi = f['52-week high'];
  if (lo != null && hi != null && hi > lo && q.price != null) {
    const pct = Math.max(0, Math.min(100, ((q.price - lo) / (hi - lo)) * 100));
    range = `<div class="range52">52-week range
      <span class="lo">${fmt.money(lo, c.currency)}</span>
      <div class="track"><div class="fill" style="width:${pct}%"></div><span class="mark" style="left:${pct}%" title="${fmt.money(q.price, c.currency)}"></span></div>
      <span class="hi">${fmt.money(hi, c.currency)}</span>
      <span class="pos">· ${pct.toFixed(0)}% of the way to the high</span></div>`;
  }

  let consensus = '';
  const a = d.analystConsensus;
  if (a) {
    const parts = [['strongBuy', '#23855a'], ['buy', '#3fb47a'], ['hold', '#8d9ab0'], ['sell', '#e0605a'], ['strongSell', '#a8322d']];
    const total = parts.reduce((s, [k]) => s + (a[k] || 0), 0) || 1;
    consensus = `<div class="consensus">Wall St. consensus
      <div class="cbar">${parts.map(([k, col]) => `<span style="width:${((a[k] || 0) / total) * 100}%;background:${col}" title="${k}: ${a[k] || 0}"></span>`).join('')}</div>
      ${(a.strongBuy || 0) + (a.buy || 0)} buy · ${a.hold || 0} hold · ${(a.sell || 0) + (a.strongSell || 0)} sell</div>`;
  }

  const news = (d.news || []).length
    ? `<details class="news"><summary>${d.news.length} recent headlines the committee is reading</summary><ul>${d.news
        .map((n) => `<li>${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.headline)}</a>` : esc(n.headline)} <span>— ${esc(n.source)}, ${esc(n.date)}</span></li>`)
        .join('')}</ul></details>`
    : '';

  $('#company').innerHTML = `
    <div class="co-head">
      <div class="co-name">
        ${c.logo ? `<img src="${esc(c.logo)}" alt="" />` : ''}
        <div><h2>${esc(c.name)}</h2><small>${esc(c.ticker)} · ${esc(c.exchange || '')} · ${esc(c.industry || '')} · Mandate: ${MANDATE_LABELS[run.mandate]}</small></div>
      </div>
      <div class="price"><b>${fmt.money(q.price, c.currency)}</b><div class="${dir}">${sign}${fmt.num(q.change)} (${sign}${fmt.num(q.changePct)}%)</div></div>
    </div>
    <div class="chips">${chips}</div>
    ${range}
    ${consensus}
    ${news}`;
  $('#company').hidden = false;
}

function renderMemo() {
  const d = run.decision, c = run.data.company;
  const elapsed = ((performance.now() - run.started) / 1000).toFixed(0);
  const list = (arr) => `<ul>${(arr || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const meter = Array.from({ length: 10 }, (_, i) => `<i class="${i < d.conviction ? 'on' : ''}"></i>`).join('');
  const sc = d.scorecard || {};
  const bar = (label, v, col) => `<div class="scorerow"><span>${label}</span><div class="track"><div class="fill" style="width:${(v || 0) * 10}%;background:${col}"></div></div><b>${v ?? '—'}</b></div>`;
  const model = [...run.models].join(', ');
  const who = (role) => {
    const s = run.seats[role] || {};
    return { label: PROVIDER_LABELS[s.provider] || '?', model: s.model || '', fallback: s.fallback };
  };
  const bullW = who('bull'), bearW = who('bear');
  const winner = (sc.bull ?? 0) === (sc.bear ?? 0) ? null : (sc.bull > sc.bear ? 'bull' : 'bear');
  const winnerLine = !winner
    ? 'The judges scored the two analysts as a tie.'
    : `Blind verdict: the <span class="winner">${winner === 'bull' ? 'Bull' : 'Bear'} (${esc(who(winner).label)})</span> made the better-supported argument.`;
  const flipCard = (seat, letter, w) => `
        <div class="flip" title="Click to flip">
          <div class="flip-inner">
            <div class="face front"><b>${seat}</b><small>Analyst ${letter} · identity hidden</small></div>
            <div class="face back ${esc(run.seats[seat === 'Bull · Avery Lang' ? 'bull' : 'bear']?.provider || '')}"><b>${seat.split(' · ')[0]} → ${esc(w.label)}</b><small>${esc(w.model)}${w.fallback ? ' (fallback)' : ''}</small></div>
          </div>
        </div>`;
  const reveal = `
    <div class="reveal"><h4>Unblinded seating, revealed after judging <span class="hint">click a card to flip</span></h4>
      <div class="seats-row">
        ${flipCard('Bull · Avery Lang', 'A', bullW)}
        ${flipCard('Bear · Morgan Reyes', 'B', bearW)}
        <div class="flip static flipped"><div class="flip-inner"><div class="face front"></div><div class="face back claude"><b>Risk Officer + PM → Claude</b><small>judges saw only "Bull" and "Bear"</small></div></div></div>
      </div>
      <p class="verdict-line">${winnerLine} Swap the seats and rerun the same ticker to test whether the result follows the argument or the model.</p>
    </div>`;
  const fcRow = (label, t, col) => {
    const pct = t.total ? Math.round((t.ok / t.total) * 100) : null;
    return `<div class="scorerow fc"><span>${label}</span><div class="track"><div class="fill" style="width:${pct ?? 0}%;background:${col}"></div></div><b>${pct == null ? '—' : pct + '%'}</b></div>
      <div class="fc-detail">${t.total ? `${t.ok} of ${t.total} figures checked out (${t.verified} verified, ${t.derived} derived)${t.mismatch ? ` · <span class="bad">${t.mismatch} wrong</span>` : ''}${t.unsupported ? ` · <span class="warn">${t.unsupported} unsupported</span>` : ''}` : 'No figures cited, or the fact-check was unavailable.'}</div>`;
  };
  const bt = auditTotals('bull'), rt = auditTotals('bear');
  const flaggedAll = [...bt.flagged.map((c) => ({ ...c, who: 'Bull' })), ...rt.flagged.map((c) => ({ ...c, who: 'Bear' }))];
  const factcheck = `
    <div class="score factcheck"><h4>Fact-check accuracy (Compliance Officer · blind, not shown to the judges)</h4>
      ${fcRow('Bull · Analyst A', bt, '#23855a')}
      ${fcRow('Bear · Analyst B', rt, '#b9433d')}
      ${flaggedAll.length ? `<ul class="flagged">${flaggedAll.slice(0, 6).map((c) => `<li><b>${c.who} ${VERDICT_ICON[c.verdict]}</b> “${esc(c.quote)}”${c.note ? ` · ${esc(c.note)}` : ''}</li>`).join('')}</ul>` : ''}
    </div>`;
  const providerStats = Object.entries(run.byProvider)
    .map(([p, v]) => `<span>${esc(PROVIDER_LABELS[p] || p)}: ${v.calls} calls · ${v.inTok.toLocaleString()} in / ${v.outTok.toLocaleString()} out</span>`)
    .join('');

  $('#memo').innerHTML = `
    <div class="letterhead">
      <div><small>INVESTMENT COMMITTEE DECISION MEMO</small><h2>${esc(c.name)} (${esc(c.ticker)})</h2></div>
      <div style="text-align:right"><small>${new Date().toLocaleString()}</small><small>Mandate: ${MANDATE_LABELS[run.mandate]} · Analysts: ${SEATING_LABELS[run.seating]} · Chair: Jordan Pierce, PM (Claude)</small></div>
    </div>
    <div class="verdict">
      <div class="badge ${esc(d.decision)}">${esc(d.decision)}</div>
      <div class="kpi">Conviction<b>${d.conviction}/10</b><div class="meter">${meter}</div></div>
      <div class="kpi">Position size<b>${fmt.num(d.position_size_pct)}%</b></div>
      <div class="kpi">Horizon<b>${esc(d.time_horizon)}</b></div>
    </div>
    <p class="headline">${esc(d.headline)}</p>
    <p class="thesis">${esc(d.thesis)}</p>
    <div class="cols">
      <div><h4>Arguments that won</h4>${list(d.winning_arguments)}</div>
      <div><h4>Key risks to monitor</h4>${list(d.key_risks)}</div>
      <div><h4>What would change our mind</h4>${list(d.would_change_mind)}</div>
    </div>
    <div class="dissent"><h4>Recorded dissent</h4>${esc(d.dissent)}</div>
    <div class="score"><h4>Debate scorecard (argument quality)</h4>
      ${bar('Bull · Analyst A', sc.bull, '#23855a')}
      ${bar('Bear · Analyst B', sc.bear, '#b9433d')}
      <p>${esc(sc.reason)}</p>
    </div>
    ${factcheck}
    ${reveal}
    <div class="runstats">
      ${providerStats}
      <span>${elapsed}s total</span>
      <span>model: ${esc(model)}</span>
      <span>data: ${esc(run.data.source)}</span>
      <span id="save-status">Saving to results…</span>
      <div class="actions">
        ${SWAP[run.seating] ? '<button class="ghost" id="swap-btn">Swap seats &amp; rerun</button>' : ''}
        <button class="ghost" id="print-btn">Print / PDF</button>
        <button id="export-btn">Export transcript (.md)</button>
      </div>
    </div>`;
  $('#memo').hidden = false;
  $('#export-btn').onclick = exportMarkdown;
  $('#print-btn').onclick = () => window.print();
  const swap = $('#swap-btn');
  if (swap) swap.onclick = () => {
    $('#seating').value = SWAP[run.seating] || run.seating;
    $('#ticker').value = run.ticker;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    $('#convene-form').requestSubmit();
  };
  setupReveal();
  $('#memo').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Flip the hidden analyst cards once the reveal scrolls into view (staggered),
// then show the verdict line. Cards can be clicked to flip back and forth.
function setupReveal() {
  const box = $('#memo .reveal');
  if (!box) return;
  const cards = [...box.querySelectorAll('.flip:not(.static)')];
  cards.forEach((c) => c.addEventListener('click', () => c.classList.toggle('flipped')));
  const go = () => {
    cards.forEach((c, i) => setTimeout(() => c.classList.add('flipped'), 900 + i * 450));
    setTimeout(() => box.classList.add('revealed'), 900 + cards.length * 450 + 500);
  };
  if (!('IntersectionObserver' in window)) return go();
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); go(); }
  }, { threshold: 0.6 });
  io.observe(box);
}

function exportMarkdown() {
  const d = run.decision, c = run.data.company;
  const bullets = (a) => (a || []).map((x) => `- ${x}`).join('\n');
  const text = `# Investment Committee Memo — ${c.name} (${c.ticker})
_${new Date().toLocaleString()} · Mandate: ${MANDATE_LABELS[run.mandate]} · Analysts: ${SEATING_LABELS[run.seating]} · Data: ${run.data.source}_

## Decision: ${d.decision} · Conviction ${d.conviction}/10 · Position ${d.position_size_pct}% · ${d.time_horizon}
**${d.headline}**

${d.thesis}

### Arguments that won
${bullets(d.winning_arguments)}

### Key risks
${bullets(d.key_risks)}

### What would change our mind
${bullets(d.would_change_mind)}

### Recorded dissent
${d.dissent}

### Scorecard (judged blind)
Bull ${d.scorecard?.bull}/10 · Bear ${d.scorecard?.bear}/10 — ${d.scorecard?.reason}

### Fact-check (Compliance Officer, blind)
${['bull', 'bear'].map((r) => { const t = auditTotals(r); return `- ${r === 'bull' ? 'Bull' : 'Bear'}: ${t.ok}/${t.total} figures checked out (${t.verified} verified, ${t.derived} derived, ${t.mismatch} wrong, ${t.unsupported} unsupported)`; }).join('\n')}
${['bull', 'bear'].flatMap((r) => auditTotals(r).flagged.map((c) => `  - ${r} ${c.verdict}: "${c.quote}"${c.note ? ` — ${c.note}` : ''}`)).join('\n')}

### Seating (revealed after judging)
- Bull: ${run.seats.bull?.provider} (${run.seats.bull?.model})${run.seats.bull?.fallback ? ' — fallback' : ''}
- Bear: ${run.seats.bear?.provider} (${run.seats.bear?.model})${run.seats.bear?.fallback ? ' — fallback' : ''}
- Risk Officer and PM: claude (${run.seats.pm?.model})

---
## Full debate transcript
${run.transcript.map((t) => `### ${AGENTS[t.role].title} (${AGENTS[t.role].name}, ${run.seats[t.role]?.provider || '?'}) — ${t.phase}\n${t.text}`).join('\n\n')}

---
_Educational simulation. Not investment advice._
`;
  const blob = new Blob([text], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `committee-${c.ticker}-${new Date().toISOString().slice(0, 10)}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
}
