// The Compliance Officer: a Claude fact-checker that audits every specific
// figure an analyst cites against the shared data packet. It runs BLIND (it
// never learns which model wrote the statement) and its findings are NOT shown
// to the judges, so it measures accuracy without influencing the verdict.

export const AUDITOR_SYSTEM = `You are the Compliance Officer of an investment committee. Your only job is to fact-check one analyst statement against the DATA PACKET. You do not judge whether the argument is persuasive.

Extract EVERY specific quantitative claim the statement presents as fact: numbers, percentages, prices, ratios, multiples, counts, dates, and rankings (e.g. "P/E of 38.8", "up 29% this year", "23 of 33 analysts"). Then classify each one:
- "verified": matches a value in the data packet (normal rounding is fine: 38.82 → "38.8" or "~39").
- "derived": not stated directly, but correctly calculated from packet values (e.g. PEG = P/E ÷ EPS growth, distance from 52-week high, a ratio of two packet numbers). Check the arithmetic; allow sensible rounding.
- "mismatch": contradicts the packet, or the arithmetic is wrong.
- "unsupported": the figure is not in the packet and cannot be derived from it (outside knowledge or invented).

Rules:
- Do NOT audit vague qualitative words ("strong", "expensive") or clearly hypothetical/illustrative numbers (e.g. "if the market falls 10%").
- A claim that a figure is MISSING from the data ("we have no backlog data") is not a quantitative claim; skip it.
- Keep each quote to 12 words or fewer, copied from the statement.
- Be strict but fair. Record your findings by calling the record_audit tool.`;

export const AUDIT_TOOL = {
  name: 'record_audit',
  description: 'Record the fact-check findings for one analyst statement.',
  input_schema: {
    type: 'object',
    properties: {
      claims: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            quote: { type: 'string', description: 'The claim as written (12 words max).' },
            verdict: { type: 'string', enum: ['verified', 'derived', 'mismatch', 'unsupported'] },
            packet_value: { type: 'string', description: 'The matching data-packet field and value, or the calculation used; empty if none.' },
            note: { type: 'string', description: 'One short sentence; required for mismatch/unsupported.' },
          },
          required: ['quote', 'verdict'],
        },
      },
    },
    required: ['claims'],
  },
};

export function buildAuditPrompt(data, statement) {
  return `DATA PACKET (as of ${data.asOf}):
\`\`\`json
${JSON.stringify({ company: data.company, quote: data.quote, fundamentals: data.fundamentals, analystConsensus: data.analystConsensus, news: data.news?.map(({ url, ...n }) => n) }, null, 1)}
\`\`\`

ANALYST STATEMENT TO FACT-CHECK:
"""
${statement}
"""

Fact-check every quantitative claim and call record_audit.`;
}

export function summarize(claims) {
  const counts = { verified: 0, derived: 0, mismatch: 0, unsupported: 0 };
  for (const c of claims) if (counts[c.verdict] !== undefined) counts[c.verdict] += 1;
  const total = claims.length;
  const ok = counts.verified + counts.derived;
  return { total, ok, counts, accuracy: total ? ok / total : null };
}
