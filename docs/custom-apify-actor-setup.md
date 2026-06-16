# Custom Apify Actor Setup

Use this when you want the hosted Vercel dashboard to run live SGCarMart scrapes without sending scrape traffic directly from Vercel.

## What to deploy

- Actor folder: [actors/sgcarmart-live](/Users/suhaelsmacbook/Documents/Playground/platinum-motoring-dashboard/actors/sgcarmart-live)
- Entry point: [src/main.ts](/Users/suhaelsmacbook/Documents/Playground/platinum-motoring-dashboard/actors/sgcarmart-live/src/main.ts)

## Recommended Apify configuration

- Runtime: default Node actor runtime
- Proxy: Apify residential proxy
- Proxy country: `SG`
- Run mode: start with `run-sync-get-dataset-items`
- Input: pass the same pricing query fields used by `/api/pricing`

## Dashboard environment variables

```bash
LIVE_SCRAPER_PROVIDER=apify
APIFY_TOKEN=...
APIFY_TASK_ID=...   # preferred
# or
APIFY_ACTOR_ID=...
```

Prefer a Task once the Actor input defaults are stable, because the dashboard then calls one saved configuration instead of rebuilding run settings each time.
