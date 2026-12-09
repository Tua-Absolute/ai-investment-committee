// Results dashboard: reads saved sessions from /api/results and answers the
// project's research questions (model vs. side, fact accuracy, swap pairs).

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COLORS = { gemini: 'var(--gemini)', claude: 'var(--claude)', gpt: 'var(--gpt)', bull: 'var(--side-bull)', bear: 'var(--side-bear)', tie: 'var(--tie)' };
const LABEL = { gemini: 'Gemini', claude: 'Claude', gpt: 'GPT', bull: 'Bull', bear: 'Bear' };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

let allRuns = [];

async function load() {
  $('#error').hidden = true;
  try {
    const res = await fetch('/api/results');
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    allRuns = j.runs || [];
    render();
  } catch (err) {
    $('#error').textContent = `Could not load results: ${err.message}`;
    $('#error').hidden = false;
  }
}

const winnerProvider = (r) => (r.winner_side === 'bull' ? r.bull_provider : r.winner_side === 'bear' ? r.bear_provider : null);
const isMixed = (r) => r.bull_provider && r.bear_provider && r.bull_provider !== r.bear_provider;

function splitBar(parts) {
  const total = parts.reduce((s, p) => s + p.n, 0);
  if (!total) return '<p class="nodata">No sessions yet.</p>';
  const segs = parts
    .filter((p) => p.n > 0)
    .map((p) => `<span style="flex:${p.n};background:${p.color}" title="${esc(p.label)}: ${p.n} of ${total} (${pct(p.n, total)}%)">${pct(p.n, total) >= 12 ? `${esc(p.label)} ${pct(p.n, total)}%` : ''}</span>`)
    .join('');
  const legend = parts.map((p) => `<span><i style="background:${p.color}"></i>${esc(p.label)} <b>${p.n}</b></span>`).join('');
  return `<div class="split" role="img" aria-label="${parts.map((p) => `${p.label} ${p.n}`).join(', ')}">${segs}</div><div class="legend">${legend}</div>`;
}

function render() {
  const showDemo = $('#f-demo').checked;
  const runs = allRuns.filter((r) => showDemo || !r.is_demo);
  $('#empty').hidden = runs.length > 0;

  // ---- head-to-head by model (mixed seatings only)
  const mixed = runs.filter(isMixed);
  const wins = {};
  let ties = 0;
  for (const r of mixed) {
    const w = winnerProvider(r);
    if (w) wins[w] = (wins[w] || 0) + 1;
    else if (r.winner_side === 'tie') ties += 1;
  }
  const models = [...new Set(mixed.flatMap((r) => [r.bull_provider, r.bear_provider]))].sort();
  $('#h2h').innerHTML = splitBar([
    ...models.map((m) => ({ label: LABEL[m] || m, n: wins[m] || 0, color: COLORS[m] || '#888' })),
    { label: 'Tie', n: ties, color: COLORS.tie },
  ]);

  // ---- average argument score by model × side
  const scoreRows = [...new Set(runs.flatMap((r) => [r.bull_provider, r.bear_provider]).filter(Boolean))].sort();
  const avg = (m, side) => mean(runs.filter((r) => r[`${side}_provider`] === m && r[`${side}_score`] != null).map((r) => r[`${side}_score`]));
  const cnt = (m, side) => runs.filter((r) => r[`${side}_provider`] === m && r[`${side}_score`] != null).length;
  $('#avgscore').innerHTML = scoreRows.length
    ? `<tr><th>Avg argument score (1–10)</th><th>as Bull</th><th>as Bear</th><th>overall</th></tr>${scoreRows
        .map((m) => {
          const b = avg(m, 'bull'), r = avg(m, 'bear');
          const all = mean(runs.flatMap((x) => [x.bull_provider === m ? x.bull_score : null, x.bear_provider === m ? x.bear_score : null]).filter((v) => v != null));
          const f = (v, n) => (v == null ? '—' : `${v.toFixed(1)} <small style="color:var(--muted)">(${n})</small>`);
          return `<tr><td><span class="tag-m ${esc(m)}">${esc(LABEL[m] || m)}</span></td><td>${f(b, cnt(m, 'bull'))}</td><td>${f(r, cnt(m, 'bear'))}</td><td>${all == null ? '—' : all.toFixed(1)}</td></tr>`;
        })
        .join('')}`
    : '';

  // ---- fact accuracy by model
  const acc = {};
  for (const r of runs) {
    for (const side of ['bull', 'bear']) {
      const m = r[`${side}_provider`];
      if (!m || r[`${side}_claims`] == null) continue;
      acc[m] ||= { claims: 0, ok: 0, sessions: 0 };
      acc[m].claims += r[`${side}_claims`];
      acc[m].ok += r[`${side}_ok`] || 0;
      acc[m].sessions += 1;
    }
  }
  const accModels = Object.keys(acc).sort();
  $('#accuracy').innerHTML = accModels.length
    ? accModels
        .map((m) => {
          const a = acc[m], p = pct(a.ok, a.claims);
          return `<div class="hbar" title="${esc(LABEL[m] || m)}: ${a.ok} of ${a.claims} figures checked out across ${a.sessions} statements-sets">
            <span><span class="tag-m ${esc(m)}">${esc(LABEL[m] || m)}</span></span>
            <div class="track"><div class="fill" style="width:${p ?? 0}%;background:${COLORS[m] || '#888'}"></div></div><b>${p == null ? '—' : p + '%'}</b></div>
            <div class="hbar-note">${a.ok} of ${a.claims} figures checked out · ${a.claims - a.ok} flagged</div>`;
        })
        .join('')
    : '<p class="nodata">No fact-checked sessions yet.</p>';

  // ---- side
  const sideW = { bull: 0, bear: 0, tie: 0 };
  for (const r of runs) if (r.winner_side) sideW[r.winner_side] += 1;
  $('#sides').innerHTML = splitBar([
    { label: 'Bull won', n: sideW.bull, color: COLORS.bull },
    { label: 'Tie', n: sideW.tie, color: COLORS.tie },
    { label: 'Bear won', n: sideW.bear, color: COLORS.bear },
  ]);

  // ---- decisions
  const dec = { BUY: 0, HOLD: 0, SELL: 0 };
  for (const r of runs) if (dec[r.decision] !== undefined) dec[r.decision] += 1;
  $('#decisions').innerHTML = splitBar([
    { label: 'BUY', n: dec.BUY, color: '#2a9a8a' },
    { label: 'HOLD', n: dec.HOLD, color: '#b9822a' },
    { label: 'SELL', n: dec.SELL, color: '#d9605a' },
  ]);

  // ---- swap pairs: same ticker + mandate, same two models, sides traded
  const SWAP_PAIRS = [['gpt-gemini', 'gemini-gpt'], ['gemini-bull', 'gemini-bear'], ['gpt-bull', 'gpt-bear']];
  const latest = {};
  for (const r of runs) {
    if (!isMixed(r)) continue;
    const k = `${r.ticker}|${r.mandate}|${r.seating}`;
    if (!latest[k]) latest[k] = r; // runs arrive newest-first
  }
  const pairs = [];
  for (const [sa, sb] of SWAP_PAIRS) {
    for (const k of Object.keys(latest)) {
      if (!k.endsWith(`|${sa}`)) continue;
      const a = latest[k], b = latest[k.slice(0, -sa.length) + sb];
      if (b) pairs.push([a, b]);
    }
  }
  const mtag = (p) => `<span class="tag-m ${esc(p)}">${esc(LABEL[p] || p)}</span>`;
  const cell = (r) => {
    const seats = `<small style="color:var(--muted)">${LABEL[r.bull_provider] || r.bull_provider} Bull · ${LABEL[r.bear_provider] || r.bear_provider} Bear</small><br>`;
    return seats + (r.winner_side === 'tie' || !r.winner_side ? '<span class="verdict-tie">tie</span>' : `${LABEL[r.winner_side]} · ${mtag(winnerProvider(r))} <small style="color:var(--muted)">${r.bull_score}–${r.bear_score}</small>`);
  };
  let sideDecided = 0, modelDecided = 0, unclear = 0;
  const pairRows = pairs.map(([a, b]) => {
    let verdict;
    if (!a.winner_side || !b.winner_side || a.winner_side === 'tie' || b.winner_side === 'tie') { verdict = '<span class="verdict-tie">Inconclusive (tie)</span>'; unclear++; }
    else if (a.winner_side === b.winner_side) { verdict = `<span class="verdict-side">Side decided it (${LABEL[a.winner_side]} won both)</span>`; sideDecided++; }
    else { verdict = `<span class="verdict-model">Model decided it (${esc(LABEL[winnerProvider(a)] || winnerProvider(a))} won both)</span>`; modelDecided++; }
    return `<tr><td><b>${esc(a.ticker)}</b></td><td>${esc(a.mandate)}</td><td>${cell(a)}</td><td>${cell(b)}</td><td>${verdict}</td></tr>`;
  });
  $('#pairs').innerHTML = pairs.length
    ? `<tr><th>Ticker</th><th>Mandate</th><th>First run</th><th>Seats swapped</th><th>Verdict</th></tr>${pairRows.join('')}`
    : '<tr><td class="nodata">No swap pairs yet. Run a ticker, then click “Swap seats &amp; rerun” on the memo.</td></tr>';

  // ---- tiles
  const ORDER = ['claude', 'gemini', 'gpt'];
  const byOrder = (xs) => [...xs].sort((x, y) => (ORDER.indexOf(x) + 99 * (ORDER.indexOf(x) < 0)) - (ORDER.indexOf(y) + 99 * (ORDER.indexOf(y) < 0)));
  const winModels = byOrder(models);
  const accList = byOrder(accModels);
  $('#tiles').innerHTML = [
    { k: 'Sessions logged', v: runs.length, s: `${mixed.length} cross-model · ${runs.length - mixed.length} other` },
    { k: 'Debates won', v: winModels.length ? winModels.map((m) => wins[m] || 0).join('–') : '—', s: winModels.length ? `${winModels.map((m) => LABEL[m] || m).join(' – ')} · ${ties} tie${ties === 1 ? '' : 's'}` : 'no cross-model sessions yet' },
    { k: 'Fact accuracy', v: accList.length ? accList.map((m) => `${pct(acc[m].ok, acc[m].claims)}%`).join(' / ') : '—', s: accList.length ? `${accList.map((m) => LABEL[m] || m).join(' / ')} figures that checked out` : 'none yet' },
    { k: 'Swap pairs', v: pairs.length, s: pairs.length ? `${sideDecided} side-decided · ${modelDecided} model-decided · ${unclear} tie` : 'none yet' },
  ].map((t) => `<div class="tile"><div class="k">${t.k}</div><div class="v">${t.v}</div><div class="s">${t.s}</div></div>`).join('');

  // ---- all runs
  $('#runs').innerHTML = runs.length
    ? `<tr><th>When</th><th>Ticker</th><th>Mandate</th><th>Bull</th><th>Bear</th><th>Score B–B</th><th>Winner</th><th>Accuracy B / B</th><th>Decision</th><th>Size</th></tr>${runs
        .map((r) => {
          const ba = pct(r.bull_ok, r.bull_claims), ra = pct(r.bear_ok, r.bear_claims);
          const tag = (p, fb) => `<span class="tag-m ${esc(p)}">${esc(LABEL[p] || p || '?')}</span>${fb ? ' <small title="fallback">↺</small>' : ''}`;
          return `<tr><td>${new Date(r.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${r.is_demo ? ' <small>(demo)</small>' : ''}</td>
            <td><b>${esc(r.ticker)}</b></td><td>${esc(r.mandate || '')}</td>
            <td>${tag(r.bull_provider, r.bull_fallback)}</td><td>${tag(r.bear_provider, r.bear_fallback)}</td>
            <td class="num">${r.bull_score ?? '—'}–${r.bear_score ?? '—'}</td>
            <td>${r.winner_side === 'tie' ? 'tie' : r.winner_side ? `${LABEL[r.winner_side]} (${esc(LABEL[winnerProvider(r)] || '')})` : '—'}</td>
            <td class="num">${ba ?? '—'}% / ${ra ?? '—'}%</td>
            <td><span class="dec ${esc(r.decision)}">${esc(r.decision)}</span> <small style="color:var(--muted)">${r.conviction ?? ''}/10</small></td>
            <td class="num">${r.position_pct ?? '—'}%</td></tr>`;
        })
        .join('')}`
    : '';
}

function exportCsv() {
  const showDemo = $('#f-demo').checked;
  const runs = allRuns.filter((r) => showDemo || !r.is_demo);
  const cols = ['created_at', 'ticker', 'company', 'mandate', 'seating', 'bull_provider', 'bull_model', 'bull_fallback', 'bear_provider', 'bear_model', 'bear_fallback', 'bull_score', 'bear_score', 'winner_side', 'bull_claims', 'bull_ok', 'bear_claims', 'bear_ok', 'decision', 'conviction', 'position_pct', 'price', 'data_source', 'is_demo'];
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const csv = [cols.join(','), ...runs.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `committee-results-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

$('#f-demo').addEventListener('change', render);
$('#refresh').addEventListener('click', load);
$('#csv').addEventListener('click', exportCsv);
load();
