// Market data from Finnhub (free tier endpoints only).
// Builds a compact "data packet" that every agent receives, so all four
// committee members argue from the SAME facts.

const BASE = 'https://finnhub.io/api/v1';

// Finnhub "metric=all" fields we pass to the agents (label → key)
const METRICS = {
  'P/E (TTM)': 'peTTM',
  'P/S (TTM)': 'psTTM',
  'P/B': 'pbQuarterly',
  'EPS (TTM)': 'epsTTM',
  'EPS growth YoY (TTM) %': 'epsGrowthTTMYoy',
  'Revenue growth YoY (TTM) %': 'revenueGrowthTTMYoy',
  'Revenue growth 3Y CAGR %': 'revenueGrowth3Y',
  'Gross margin (TTM) %': 'grossMarginTTM',
  'Net margin (TTM) %': 'netProfitMarginTTM',
  'ROE (TTM) %': 'roeTTM',
  'Debt/Equity (quarterly)': 'totalDebt/totalEquityQuarterly',
  'Current ratio (quarterly)': 'currentRatioQuarterly',
  'Dividend yield %': 'dividendYieldIndicatedAnnual',
  'Beta': 'beta',
  '52-week high': '52WeekHigh',
  '52-week low': '52WeekLow',
  '52-week price return %': '52WeekPriceReturnDaily',
  '13-week price return %': '13WeekPriceReturnDaily',
  'Return vs S&P 500, 52 weeks %': 'priceRelativeToS&P50052Week',
};

async function get(path, key) {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${BASE}${path}${sep}token=${encodeURIComponent(key)}`);
  if (res.status === 429) throw new Error('Finnhub rate limit reached — wait a minute and try again.');
  if (!res.ok) throw new Error(`Finnhub ${path.split('?')[0]} returned ${res.status}`);
  return res.json();
}

const isoDate = (d) => d.toISOString().slice(0, 10);
const round = (n, dp = 2) => (typeof n === 'number' && isFinite(n) ? Number(n.toFixed(dp)) : null);

export async function getMarketData(ticker, key) {
  const to = new Date();
  const from = new Date(Date.now() - 14 * 24 * 3600 * 1000);

  const [quote, profile, metric, recs, news] = await Promise.all([
    get(`/quote?symbol=${ticker}`, key),
    get(`/stock/profile2?symbol=${ticker}`, key),
    get(`/stock/metric?symbol=${ticker}&metric=all`, key).catch(() => ({})),
    get(`/stock/recommendation?symbol=${ticker}`, key).catch(() => []),
    get(`/company-news?symbol=${ticker}&from=${isoDate(from)}&to=${isoDate(to)}`, key).catch(() => []),
  ]);

  if (!profile || !profile.name || !quote || !quote.c) {
    const err = new Error(`No data found for "${ticker}". Check the ticker symbol (US-listed stocks work best).`);
    err.status = 404;
    throw err;
  }

  const m = (metric && metric.metric) || {};
  const fundamentals = {};
  for (const [label, k] of Object.entries(METRICS)) {
    const v = round(m[k]);
    if (v !== null) fundamentals[label] = v;
  }

  const latestRec = Array.isArray(recs) && recs.length ? recs[0] : null;

  return {
    source: 'Finnhub',
    demo: false,
    asOf: new Date().toISOString(),
    company: {
      name: profile.name,
      ticker: profile.ticker || ticker,
      exchange: profile.exchange,
      industry: profile.finnhubIndustry,
      country: profile.country,
      currency: profile.currency,
      ipo: profile.ipo,
      website: profile.weburl,
      logo: profile.logo,
      marketCapMillions: round(profile.marketCapitalization, 0),
    },
    quote: {
      price: round(quote.c),
      change: round(quote.d),
      changePct: round(quote.dp),
      dayHigh: round(quote.h),
      dayLow: round(quote.l),
      prevClose: round(quote.pc),
    },
    fundamentals,
    analystConsensus: latestRec
      ? {
          period: latestRec.period,
          strongBuy: latestRec.strongBuy,
          buy: latestRec.buy,
          hold: latestRec.hold,
          sell: latestRec.sell,
          strongSell: latestRec.strongSell,
        }
      : null,
    news: (Array.isArray(news) ? news : [])
      .sort((a, b) => b.datetime - a.datetime)
      .slice(0, 30) // candidate pool; lib/news.js picks the final 8 across all sources
      .map((n) => ({
        date: isoDate(new Date(n.datetime * 1000)),
        ts: n.datetime * 1000,
        source: n.source,
        provider: 'Finnhub',
        kind: 'news',
        headline: n.headline,
        summary: (n.summary || '').slice(0, 280),
        url: n.url,
      })),
  };
}
