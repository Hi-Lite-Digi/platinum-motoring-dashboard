# Apify Task Contract

This dashboard now supports two live-source modes:

1. `APIFY_ACTOR_ID`
   Uses the public SGcarmart actor directly.
2. `APIFY_TASK_ID`
   Uses your own Apify Task.

The second option is the right production shape for Platinum Motoring.

## Why the task path is better

The public SGcarmart actor is real and live, but its published input only exposes broad crawl controls such as `maxItems`, `vehicleType`, and `includeDealerDetails`.

For Fredrick's workflow, the scraper should target a specific make/model/year/variant query so you are not paying to crawl a broad slice of the catalogue on every dashboard request.

## Expected input

When `APIFY_TASK_ID` is set, the dashboard sends this payload:

```json
{
  "make": "Toyota",
  "model": "Alphard",
  "year": 2020,
  "variant": "2.5 SC",
  "sellerType": "all",
  "maxMileageKm": 150000,
  "maxOwners": 2,
  "includeNearExpiry": false,
  "searchQuery": "Toyota Alphard 2020 2.5 SC",
  "maxItems": 120,
  "includeDealerDetails": true
}
```

Your Apify Task should accept those fields or safely ignore the ones it does not use.

## Expected output

The dashboard expects each output item to contain the same core fields exposed by the public actor:

- `listingId`
- `listingUrl`
- `make`
- `model`
- `carModel`
- `price`
- `depreciationPerYear`
- `registrationDate`
- `yearManufactured`
- `mileageKm`
- `coeLeft`
- `deregValue`
- `owners`
- `dealerName`
- `tag`
- `adType`
- `postedDate`
- `updatedDate`
- `scrapedAt`

## Recommendation

Start with the public actor to prove the live path.

Then create a custom Apify Task that:

- searches exact SGcarmart results for the requested model
- paginates only those result pages
- keeps Singapore residential proxy configuration in Apify
- returns the same flat output schema

Once that task exists, set `APIFY_TASK_ID` and the dashboard will use it automatically.
