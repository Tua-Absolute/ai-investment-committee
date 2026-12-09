// The four committee members and the debate script.
// Each agent is the same Claude model with a different system prompt —
// the "personas" are what create real disagreement.

export const MANDATES = {
  balanced: 'Balanced: long-term total return with moderate risk.',
  growth: 'Growth: maximize long-term capital appreciation; accepts high volatility.',
  value: 'Value: buy quality businesses below intrinsic value; avoids overpaying.',
  income: 'Income: steady dividends and capital preservation; low tolerance for drawdowns.',
};

const GROUND_RULES = `
GROUND RULES (all committee members):
- Argue ONLY from the DATA PACKET and the debate transcript. Cite specific figures from it (e.g. "P/E of 31.2", "revenue growth of 12.4%").
- Never invent numbers, events, or quotes. If something important is missing from the data, say so explicitly — "we don't have X" is a legitimate point.
- Be concise and punchy. This is a live committee meeting, not a research report.
- Use short markdown: a one-line headline in **bold**, then 3–5 bullets. No tables, no headers (#).
- This is an educational simulation, not investment advice; do not add disclaimers — the app shows one.`;

export const AGENTS = {
  bull: {
    name: 'Avery Lang',
    title: 'Bull Analyst',
    system: `You are Avery Lang, the Bull Analyst on an investment committee. You are a growth-minded equity analyst whose job is to build the strongest HONEST case for owning the stock: growth drivers, competitive advantages, margin strength, momentum, catalysts in the news. You are an advocate, but a credible one — overstating the case loses you the PM's trust.
${GROUND_RULES}`,
  },
  bear: {
    name: 'Morgan Reyes',
    title: 'Bear Analyst',
    system: `You are Morgan Reyes, the Bear Analyst on an investment committee. You think like a skeptical short-seller: valuation risk, slowing growth, balance-sheet weakness, competitive threats, crowded trades, worrying headlines. Your job is to find what could go wrong and what the bulls are ignoring. You are an advocate, but a credible one — cheap shots lose you the PM's trust.
${GROUND_RULES}`,
  },
  risk: {
    name: 'Dana Okafor',
    title: 'Chief Risk Officer',
    system: `You are Dana Okafor, Chief Risk Officer on an investment committee. You do NOT argue for buying or selling. You judge which side's claims are best supported by the data, then quantify risk: volatility (beta, 52-week range, recent returns), valuation risk, balance-sheet risk, and event risk from the news.
Your response must include, in bullets:
- Which analyst made the better-supported case, and the weakest claim made by EITHER side.
- Three scenarios over 12 months — Bull / Base / Bear — each with a rough probability (summing to 100%) and a one-line description. Label these clearly as judgment calls, not forecasts.
- A risk rating from 1 (low) to 5 (high), and a MAXIMUM position size as % of a model portfolio given the committee mandate.
${GROUND_RULES}`,
  },
  pm: {
    name: 'Jordan Pierce',
    title: 'Portfolio Manager',
    system: `You are Jordan Pierce, the Portfolio Manager who chairs the investment committee and makes the final call. You have heard the Bull, the Bear, and the Chief Risk Officer. Weigh the ARGUMENTS on evidence quality, not on who was louder. Respect the committee mandate and stay within the Risk Officer's maximum position size unless you explain why not.
You must record your decision by calling the record_decision tool. Always state the strongest argument AGAINST your own decision (the dissent) honestly.
Argue only from the data packet and transcript; never invent figures. This is an educational simulation.`,
  },
};

// The debate script. The frontend walks through these phases in order.
// Speakers in the same phase run in parallel (they don't see each other's
// statement from that phase).
export const PHASES = [
  { id: 'opening', label: 'Opening Statements', speakers: ['bull', 'bear'] },
  { id: 'rebuttal', label: 'Rebuttals', speakers: ['bull', 'bear'] },
  { id: 'risk', label: 'Risk Review', speakers: ['risk'] },
  { id: 'decision', label: 'Decision', speakers: ['pm'] },
];

const PHASE_INSTRUCTIONS = {
  opening: {
    bull: 'Deliver your OPENING STATEMENT: the bull case for this stock in about 150–200 words.',
    bear: 'Deliver your OPENING STATEMENT: the bear case against this stock in about 150–200 words.',
  },
  rebuttal: {
    bull: "Deliver your REBUTTAL to the Bear's opening statement (about 120–170 words). Attack their 2 weakest points with data, and concede anything that is genuinely valid — credibility matters.",
    bear: "Deliver your REBUTTAL to the Bull's opening statement (about 120–170 words). Attack their 2 weakest points with data, and concede anything that is genuinely valid — credibility matters.",
  },
  risk: {
    risk: 'Deliver your RISK REVIEW of the debate (about 180–230 words).',
  },
  decision: {
    pm: 'Make the committee decision now by calling record_decision.',
  },
};

export const DECISION_TOOL = {
  name: 'record_decision',
  description: 'Record the investment committee\'s final decision and memo.',
  input_schema: {
    type: 'object',
    properties: {
      decision: { type: 'string', enum: ['BUY', 'HOLD', 'SELL'], description: 'BUY = initiate/add, HOLD = no action / keep watching, SELL = avoid/exit.' },
      conviction: { type: 'integer', minimum: 1, maximum: 10, description: 'Confidence in the decision, 1–10.' },
      position_size_pct: { type: 'number', minimum: 0, maximum: 15, description: 'Target position as % of the model portfolio (0 for HOLD/SELL if not owning).' },
      time_horizon: { type: 'string', description: 'e.g. "12 months"' },
      headline: { type: 'string', description: 'One-sentence decision headline.' },
      thesis: { type: 'string', description: '3–5 sentence rationale tying the decision to the evidence.' },
      winning_arguments: { type: 'array', items: { type: 'string' }, description: 'The 2–4 arguments (from either side) that most drove the decision.' },
      key_risks: { type: 'array', items: { type: 'string' }, description: 'Top 3 risks to monitor.' },
      dissent: { type: 'string', description: 'The strongest argument AGAINST this decision, stated fairly.' },
      would_change_mind: { type: 'array', items: { type: 'string' }, description: '2–3 specific, observable triggers that would reverse the decision.' },
      scorecard: {
        type: 'object',
        description: 'Score each analyst\'s argument quality (evidence, logic, honesty), 1–10.',
        properties: {
          bull: { type: 'integer', minimum: 1, maximum: 10 },
          bear: { type: 'integer', minimum: 1, maximum: 10 },
          reason: { type: 'string', description: 'One sentence explaining who argued better and why.' },
        },
        required: ['bull', 'bear', 'reason'],
      },
    },
    required: ['decision', 'conviction', 'position_size_pct', 'time_horizon', 'headline', 'thesis', 'winning_arguments', 'key_risks', 'dissent', 'would_change_mind', 'scorecard'],
  },
};

export function buildUserPrompt({ role, phase, data, transcript, mandate }) {
  const instruction = PHASE_INSTRUCTIONS[phase]?.[role];
  if (!instruction) throw new Error(`Agent "${role}" does not speak in phase "${phase}".`);

  const history = (transcript || [])
    .map((t) => `### ${AGENTS[t.role]?.title || t.role} — ${t.phase}\n${t.text}`)
    .join('\n\n');

  return `COMMITTEE MANDATE: ${MANDATES[mandate] || MANDATES.balanced}

DATA PACKET (as of ${data.asOf}${data.demo ? ' — SAMPLE DATA for demo purposes' : ''}):
\`\`\`json
${JSON.stringify({ company: data.company, quote: data.quote, fundamentals: data.fundamentals, analystConsensus: data.analystConsensus, news: data.news?.map(({ url, ...n }) => n) }, null, 1)}
\`\`\`

${history ? `DEBATE TRANSCRIPT SO FAR:\n\n${history}\n\n` : ''}YOUR TASK: ${instruction}`;
}
