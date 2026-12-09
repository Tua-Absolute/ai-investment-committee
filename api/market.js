// GET /api/market?ticker=AAPL  → the shared data packet for the committee
import { getMarketData } from '../lib/finnhub.js';
import { buildNews, startExternalNews } from '../lib/news.js';
import { demoMarketData } from '../lib/demo.js';
import { sendJson, queryParam } from '../lib/http.js';

export default async function handler(req, res) {
  const ticker = (queryParam(req, 'ticker') || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(ticker)) {
    return sendJson(res, 400, { error: 'Enter a valid ticker symbol, e.g. AAPL or MSFT.' });
  }

  const key = process.env.FINNHUB_API_KEY;
  if (!key) return sendJson(res, 200, demoMarketData());

  try {
    const external = startExternalNews(ticker); // Marketaux + SEC run in parallel with Finnhub
    const data = await getMarketData(ticker, key);
    // Mix Finnhub, Marketaux and SEC EDGAR into the 8 most relevant items.
    const { news, sources } = await buildNews({ ticker, companyName: data.company.name, finnhubNews: data.news, external });
    data.news = news;
    data.newsSources = sources;
    data.source = ['Finnhub', ...['Marketaux', 'SEC EDGAR'].filter((s) => sources[s]?.ok)].join(' + ');
    return sendJson(res, 200, data);
  } catch (err) {
    return sendJson(res, err.status || 502, { error: err.message });
  }
}
