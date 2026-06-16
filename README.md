# Platinum Motoring Pricing Dashboard

Low-cost Vercel-ready dashboard prototype for the Platinum Motoring AI Pricing Agent.

## What is included

- Query-driven pricing dashboard for the models in the pilot dataset
- Filtering rules from the brief:
  - paid listing removal
  - mileage threshold
  - owner count limit
  - COE guardrail
  - asking-price deviation filter
  - #1 vs #2 anomaly check
- Historical purchase intelligence summary
- Watchlist panel
- Minimal-cost deployment guidance for Vercel
- First-party SGCarMart live scraper
- Optional custom Apify worker for production-safe live scraping

## Why this architecture is cheap

- One Next.js app serves both the dashboard UI and the lightweight API route.
- No external database is required for the pilot.
- Watchlist monitoring is designed to stay asynchronous, so Vercel does not pay the cost of running a headless browser on every request.
- The scraper is bounded and cached, so live refreshes stay cheap during the pilot.
- Production-safe live scraping runs through the custom Apify worker while Vercel keeps serving the dashboard and API shell.

## Local run

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Live scraper setup

1. Copy `.env.example` to `.env.local`.
2. Keep `SGCARMART_SCRAPER_ENABLED=true`.
3. Tune the runtime only if needed:
   - `SGCARMART_MAX_PAGES`
   - `SGCARMART_MAX_DETAILS`
   - `SGCARMART_CACHE_TTL_MS`
4. For production, prefer:
   - `LIVE_SCRAPER_PROVIDER=apify`
   - `APIFY_TOKEN`
   - `APIFY_TASK_ID` or `APIFY_ACTOR_ID`

The dashboard automatically prefers the custom Apify worker when configured. Without Apify credentials, local development uses the direct scraper and hosted Vercel deployments fall back to the seeded dataset instead of sending Vercel-origin scrape traffic that SGCarMart blocks.

See [docs/sgcarmart-scraper-contract.md](/Users/suhaelsmacbook/Documents/Playground/platinum-motoring-dashboard/docs/sgcarmart-scraper-contract.md) for the scraper payload and output contract, and [docs/custom-apify-actor-setup.md](/Users/suhaelsmacbook/Documents/Playground/platinum-motoring-dashboard/docs/custom-apify-actor-setup.md) for the hosted production path.

## Production upgrade path

1. Keep the dashboard on Vercel Hobby.
2. Run the custom SGCarMart scraper from the included Apify actor for production traffic.
3. Use the included async Apify actor run flow first, then move to scheduled snapshot writes if query volume grows.
4. Persist historical CSV imports to Vercel Blob only when team editing is needed.
5. Add one daily watchlist scan with Vercel Cron or an Apify schedule later.

## Routes

- `GET /api/health`
- `POST /api/pricing`

## Notes

The dashboard is intentionally honest about scope. It proves the product UX, scoring logic, and lean deployment model first. The direct scraper is real and queryable locally from the dashboard, but SGCarMart blocks Vercel-origin traffic in production, so the included custom Apify actor is the practical live path for the hosted dashboard.
