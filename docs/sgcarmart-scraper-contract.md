# SGCarMart Scraper Contract

The dashboard now uses a first-party SGCarMart scraper behind `POST /api/pricing`.

## What the scraper does

1. Search SGCarMart by make and model on the live used-cars listing pages.
2. Pull a bounded number of result pages.
3. Shortlist likely comparables from the embedded page payload.
4. Hydrate each shortlisted listing from its own detail page.
5. Normalize the result into the dashboard's `Listing` shape.

## Runtime controls

Set these in `.env.local` if you want to tune cost or response time:

```bash
SGCARMART_SCRAPER_ENABLED=true
SGCARMART_ALLOW_VERCEL_DIRECT=false
SGCARMART_MAX_PAGES=3
SGCARMART_MAX_DETAILS=18
SGCARMART_CACHE_TTL_MS=180000
LIVE_SCRAPER_PROVIDER=auto
APIFY_TOKEN=
APIFY_TASK_ID=
APIFY_ACTOR_ID=
```

## Returned listing fields

Each live listing is normalized to:

- `id`
- `listingUrl`
- `make`
- `model`
- `year`
- `variant`
- `sellerType`
- `tag`
- `askingPrice`
- `mileageKm`
- `owners`
- `coeMonthsRemaining`
- `parfValue`
- `daysLive`
- `dealerName`
- `listedAt`

## Why this shape works

It preserves the same pricing-engine contract that the seeded prototype already used, so the dashboard UI and rule engine do not need to care whether the source is mock data or live SGCarMart data.

## Scale-up path

The current implementation is intentionally bounded and cached so it remains cheap on Vercel Hobby. If Platinum Motoring later wants heavier refresh frequency, the next step is not changing the UI. The next step is moving the same scraper contract to a scheduled worker that writes cached snapshots for the dashboard to read.
