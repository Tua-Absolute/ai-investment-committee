# AI Investment Committee

Two AI models debate a stock using live market data. **GPT, Gemini and Claude can take the Bull and Bear seats, and Claude, judging blind, plays the Risk Officer and the Portfolio Manager who makes the call.** A Compliance Officer fact-checks every figure the analysts cite.

**Team:** Josh Hansen · Connor Dipple · Landen Miller. Final project for FinTech and AI Applications, North Dakota State University, Fall 2026.

### Multi-model seating
| Analysts setting | Bull | Bear | Risk Officer + PM |
|---|---|---|---|
| GPT Bull vs Gemini Bear | GPT | Gemini | Claude |
| Gemini Bull vs GPT Bear | Gemini | GPT | Claude |
| Gemini Bull vs Claude Bear | Gemini | Claude | Claude |
| Claude Bull vs Gemini Bear | Claude | Gemini | Claude |
| GPT Bull vs Claude Bear | GPT | Claude | Claude |
| Claude Bull vs GPT Bear | Claude | GPT | Claude |
| Claude vs Claude | Claude | Claude | Claude |

### Results (30 live sessions, 12 stocks, Nov 18 to Dec 3, 2026)
| Model | Debates | Won | Lost | Tied | Win rate | Figures accurate |
|---|---|---|---|---|---|---|
| Claude | 18 | 14 | 1 | 3 | 78% | 99.1% |
| GPT | 20 | 9 | 4 | 7 | 45% | 99.7% |
| Gemini | 22 | 0 | 18 | 4 | 0% | 98.0% |

In 9 swap pairs (same stock, models trading seats) the same model won both runs 5 times and the same side never did: the model decides the debate, not the side. Limits: Claude is also the judge, 30 sessions is a pilot, and the committee never issued a SELL.

- **Blind judging:** the judges only ever see "Bull Analyst" and "Bear Analyst". The server also redacts AI model names (Gemini, Claude, OpenAI…) from the transcript before any agent reads it.
- **Reveal:** the audience sees model badges live. The memo reveals the seating after the scorecard and states which model won the argument.
- **Fallback:** if Gemini errors before speaking, Claude takes the seat and the card says so, so a live demo never crashes.
- **Three news sources:** Finnhub company news, Marketaux (5,000+ outlets, with per-article sentiment) and SEC EDGAR filings (8-K, 10-Q, 10-K…). `lib/news.js` scores every item for recency and relevance, removes syndicated duplicates, caps any single outlet at 3, and keeps the best 8.
- **Fact-checker (Compliance Officer):** after every analyst statement, a blind Claude auditor checks each cited figure against the data packet: ✓ verified, ≈ correctly derived, ✗ wrong, ⚠ unsupported. Results show under each card and as an accuracy score in the memo. The judges never see the audit, so it measures accuracy without influencing the verdict.
- **Results dashboard (`/results.html`):** every finished session is saved to Supabase automatically. The dashboard shows head-to-head wins by model, fact accuracy by model, wins by side, decisions, swap-pair verdicts, and every session, with CSV export.
- **The experiment:** run the same ticker with the seats swapped. If the same *side* wins both times, the result follows the argument; if the same *model* wins, it follows the model.

| Seat | Agent | Job |
|---|---|---|
| 🟢 Bull Analyst | Avery Lang | Builds the strongest *honest* case to own the stock |
| 🔴 Bear Analyst | Morgan Reyes | Thinks like a short-seller: valuation, competition, risk |
| 🟠 Chief Risk Officer | Dana Okafor | Judges which side's evidence is stronger, builds scenarios, caps position size |
| 🔵 Portfolio Manager | Jordan Pierce | Weighs everything and issues a structured decision memo with a recorded dissent |

**Flow:** Opening statements → Rebuttals → Risk review → Decision memo (BUY / HOLD / SELL, conviction, position size, thesis, risks, dissent, triggers that would change the decision, and a scorecard of who argued better).

## Run it locally

You need Node 18 or newer. There are **no npm dependencies**, so you don't need to run `npm install`.

```bash
cp .env.example .env      # then paste your keys in (or leave blank for demo mode)
node dev-server.js        # → http://localhost:3000
```

- **Without keys** the app runs in **demo mode**: it replays a scripted debate about a *fictional* company (Northwind Robotics). Use this to rehearse the presentation for free.
- **`ANTHROPIC_API_KEY`**: get one at console.anthropic.com.
- **`FINNHUB_API_KEY`**: free key at finnhub.io.
- **`ANTHROPIC_MODEL`** (optional): defaults to `claude-sonnet-5-5`.
- **`GEMINI_API_KEY`**: from aistudio.google.com. Without it, Gemini seats fall back to Claude.
- **`GEMINI_MODEL`** (optional): defaults to `gemini-3.8-flash`.
- **`OPENAI_API_KEY`**: from platform.openai.com. Without it, GPT seats fall back to Claude.
- **`OPENAI_MODEL`** (optional): defaults to `gpt-5.6-terra`.
- **`SUPABASE_URL`, `SUPABASE_KEY`**: results database (project URL + publishable key, used server-side only). Table `committee_runs`; row-level security allows insert and read only.

## Deploy to Vercel

1. Push this folder to a GitHub repo and import it in Vercel (Framework preset: **Other**, no build command).
2. Add the environment variables above under Project → Settings → Environment Variables.
3. Deploy. `vercel.json` serves `/public` and gives the agent function a 60s timeout.

## How it works

```
browser (public/app.js)                     server (Vercel functions)
──────────────────────                      ─────────────────────────
GET  /api/market?ticker=XYZ  ───────────▶   lib/finnhub.js → one shared "data packet"
for each phase:
  POST /api/agent {role, phase,  ───────▶   lib/agents.js builds the persona prompt + transcript
       data, transcript}                    lib/anthropic.js streams Claude's reply
  ◀── NDJSON stream of text ────────────    (PM uses forced tool-calling → structured JSON memo)
render memo + token/latency stats
```

Design choices worth talking about in the presentation:

- **One model, four personas.** Disagreement comes from the system prompts in `lib/agents.js`, not from different models.
- **Shared facts, grounded arguments.** Every agent gets the identical data packet. The prompts forbid invented numbers and require agents to say when data is missing.
- **No peeking.** Bull and Bear write their openings in parallel without seeing each other's. Rebuttals only see the openings.
- **Structured output.** The PM *must* call the `record_decision` tool, so the memo is always machine-readable JSON with the same fields.
- **Forced honesty.** The PM must state the strongest argument *against* its own decision, and scores each analyst on argument quality.
- **Transparency.** Every run shows the number of Claude calls, tokens used, latency and the data source.

## Keeping the database awake

Supabase pauses free-tier projects after about 7 days without activity. `api/keepalive.js` runs a tiny read-only query, and a Vercel Cron Job in `vercel.json` calls it once a day.

## Files

```
api/market.js      GET  market data packet (Finnhub, or demo data)
api/agent.js       POST one agent turn, streamed as NDJSON
api/audit.js       POST fact-check one analyst statement (Compliance Officer)
api/results.js     GET/POST saved sessions (Supabase)
lib/audit.js       fact-checker prompt + schema
lib/agents.js      personas, debate phases, PM decision schema   ← tune prompts here
lib/anthropic.js   Claude Messages API client (fetch, streaming + tool use)
lib/gemini.js      Gemini API client (fetch, streaming)
lib/finnhub.js     Finnhub client → compact data packet
lib/demo.js        demo-mode data and script
public/            index.html, app.js (committee) · results.html, results.js (dashboard)
dev-server.js      local server that mimics Vercel routing
```

_Educational simulation for a FinTech & AI Applications course. Not investment advice._
