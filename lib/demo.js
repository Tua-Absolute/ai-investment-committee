// DEMO MODE — used when API keys are missing, so the UI can be developed and
// rehearsed without spending API credits. Uses a FICTIONAL company so no one
// mistakes sample numbers for real market data.

export function demoMarketData() {
  return {
    source: 'Sample data (fictional company)',
    demo: true,
    asOf: new Date().toISOString(),
    company: {
      name: 'Northwind Robotics Inc. (fictional)',
      ticker: 'NWRB',
      exchange: 'DEMO EXCHANGE',
      industry: 'Industrial Automation',
      country: 'US',
      currency: 'USD',
      ipo: '2016-05-12',
      website: '',
      logo: '',
      marketCapMillions: 48200,
    },
    quote: { price: 142.37, change: 2.18, changePct: 1.56, dayHigh: 143.9, dayLow: 139.8, prevClose: 140.19 },
    fundamentals: {
      'P/E (TTM)': 38.4,
      'P/S (TTM)': 6.1,
      'EPS (TTM)': 3.71,
      'EPS growth YoY (TTM) %': 22.5,
      'Revenue growth YoY (TTM) %': 17.8,
      'Gross margin (TTM) %': 46.2,
      'Net margin (TTM) %': 15.9,
      'ROE (TTM) %': 21.3,
      'Debt/Equity (quarterly)': 0.84,
      'Current ratio (quarterly)': 1.6,
      'Beta': 1.42,
      '52-week high': 151.2,
      '52-week low': 88.05,
      '52-week price return %': 48.7,
      '13-week price return %': 9.4,
    },
    analystConsensus: { period: 'latest', strongBuy: 9, buy: 14, hold: 8, sell: 2, strongSell: 0 },
    news: [
      { date: 'recent', source: 'Sample Wire', headline: 'Northwind wins multi-year warehouse automation contract with major retailer', summary: 'Deal expected to contribute meaningfully to backlog over three years.' },
      { date: 'recent', source: 'Sample Wire', headline: 'Rival unveils lower-cost robotic arm, pressuring industry pricing', summary: 'Analysts flag potential margin pressure for incumbents.' },
      { date: 'recent', source: 'Sample Wire', headline: 'Northwind CFO says supply-chain costs have stabilized', summary: 'Management reiterated full-year guidance.' },
    ],
  };
}

const SPEECH = {
  'bull:opening': `**Northwind is a compounder hiding in plain sight — growth AND profitability.**
- Revenue is growing **17.8%** YoY while EPS grows faster at **22.5%** — operating leverage is kicking in.
- **46.2%** gross margin and **21.3%** ROE are elite for industrial hardware; this is a moat, not a commodity.
- The new multi-year retailer contract adds visible backlog — demand isn't a guess, it's signed.
- The Street agrees: **23 of 33** analysts rate it Buy or Strong Buy, only 2 Sells.
- A 38x P/E looks rich until you notice earnings growing 22% a year — the multiple shrinks fast if they deliver.`,
  'bear:opening': `**Priced for perfection in a business about to face a price war.**
- At **38.4x** earnings and **6.1x** sales, the market has already paid for years of flawless execution.
- The stock is up **48.7%** in 52 weeks and sits near its **$151.20** high — late money is chasing.
- A rival just launched a **lower-cost robotic arm**; the 46% gross margin is exactly what competition attacks.
- **Beta of 1.42** means if the market sells off 10%, expect ~14% here — painful at this valuation.
- We have no data on customer concentration — one big retailer contract cuts both ways.`,
  'bull:rebuttal': `**The bear is describing a risk, not a thesis.**
- "Price war" rests on ONE headline about a rival product — there's no evidence in our data that margins are falling yet.
- A 38x P/E on 22.5% EPS growth is a PEG under 2 — expensive, not absurd.
- **Concession:** the 1.42 beta is real; position sizing should respect it.
- Momentum (+48.7%) reflects fundamentals that improved — revenue, EPS and ROE all support the move.`,
  'bear:rebuttal': `**"Analysts agree" is not an argument — it's the crowd.**
- 23 Buy ratings means the good news is consensus and likely priced in; surprises from here skew negative.
- One contract doesn't make a moat — we have no backlog figures, only a headline.
- **Concession:** the profitability numbers are genuinely strong; this isn't a broken company.
- My point stands on valuation: great company, wrong price, with the stock just 6% below its high.`,
  'risk:opening': `**Both sides used the data honestly; the bear's valuation case is better supported, the bull's quality case is undeniable.**
- **Weakest claim:** the bear's "price war" — one headline about a competitor is not evidence of margin erosion.
- **Bull (25%):** contract backlog drives a guidance raise; stock re-rates higher.
- **Base (50%):** growth continues but the multiple compresses; roughly flat returns.
- **Bear (25%):** margin pressure plus a market pullback; a 25–30% drawdown is plausible at beta 1.42.
- *Scenario probabilities are judgment calls, not forecasts.*
- **Risk rating: 4 / 5. Maximum position: 3% of the model portfolio.**`,
};

export function demoSpeech(role, phase) {
  return SPEECH[`${role}:${phase === 'risk' ? 'opening' : phase}`] || '**(demo)** No scripted line for this turn.';
}

export function demoDecision() {
  return {
    decision: 'BUY',
    conviction: 6,
    position_size_pct: 2,
    time_horizon: '12 months',
    headline: 'Initiate a starter position: quality business, but valuation demands a small size.',
    thesis:
      'Northwind combines double-digit revenue growth with elite margins and returns on equity, which the bear conceded. The bear\'s valuation and volatility concerns are well-founded, so we size below the Risk Officer\'s 3% cap. A 2% starter position lets us participate in the base and bull scenarios while limiting damage in a drawdown.',
    winning_arguments: [
      'Bull: EPS growing faster than revenue shows operating leverage.',
      'Bear: 38x P/E near the 52-week high leaves little margin of safety.',
      'Risk: beta of 1.42 implies outsized drawdowns in a market sell-off.',
    ],
    key_risks: ['Gross margin compression from lower-cost competitors', 'Multiple compression in a market pullback', 'Unknown customer concentration'],
    dissent: 'At 38x earnings with the stock near its high and the good news already reflected in consensus ratings, waiting for a pullback may offer a far better entry.',
    would_change_mind: ['Gross margin falls below 43% in the next quarter', 'Guidance cut or loss of the retail contract', 'A 20%+ pullback without fundamental damage (would add)'],
    scorecard: { bull: 7, bear: 8, reason: 'The bear made the tighter evidence-based case on valuation, but overreached on the price-war claim.' },
  };
}
