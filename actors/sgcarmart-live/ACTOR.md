# Platinum Motoring SGCarMart Live Scraper

Private Apify Actor for the Platinum Motoring dashboard. It runs the custom SGCarMart scraper against a single pricing query, uses Apify residential proxies, and returns normalized listings for the dashboard's `/api/pricing` route.

## Runtime

- Input: one pricing query
- Output: one dataset item with `query`, `listings`, and `meta`
- Transport back to the dashboard: `run-sync-get-dataset-items`

## Why this exists

SGCarMart blocks Vercel-origin requests in production. The dashboard stays on Vercel, while this Actor runs the same scraper from Apify with residential proxy support.

## Local development

```bash
cd actors/sgcarmart-live
npm install
npm run start
```

For a local run outside Apify, the Actor falls back to direct network requests if no Apify proxy is available.
