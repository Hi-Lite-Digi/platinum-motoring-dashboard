import { Actor } from "apify";
import { Impit } from "impit";

import {
  fetchLiveListingsFromSgCarMart,
  SgCarMartHttpError,
  type SgCarMartScraperOptions,
} from "./shared/sgcarmart-scraper.js";
import type { PricingQuery, SellerType } from "./shared/types.js";

type ActorInput = Partial<PricingQuery> & {
  maxDetails?: number;
  maxPages?: number;
  proxyCountryCode?: string;
};

function normalizeQuery(input: ActorInput): PricingQuery {
  const year = typeof input.year === "number" && Number.isFinite(input.year) ? input.year : "";
  const sellerType = input.sellerType === "dealer" || input.sellerType === "private" ? input.sellerType : "all";

  return {
    includeNearExpiry: Boolean(input.includeNearExpiry),
    make: String(input.make ?? "").trim(),
    maxMileageKm:
      typeof input.maxMileageKm === "number" && Number.isFinite(input.maxMileageKm) ? input.maxMileageKm : 150000,
    maxOwners: typeof input.maxOwners === "number" && Number.isFinite(input.maxOwners) ? input.maxOwners : 2,
    model: String(input.model ?? "").trim(),
    sellerType: sellerType satisfies SellerType,
    variant: String(input.variant ?? "").trim(),
    year,
  };
}

async function buildFetchText(proxyCountryCode: string) {
  const proxyConfiguration = await Actor.createProxyConfiguration({
    countryCode: proxyCountryCode,
    groups: ["RESIDENTIAL"],
  });
  const proxyUrl = await proxyConfiguration?.newUrl(`sgcarmart_${Date.now()}`);

  if (!proxyUrl) {
    return undefined;
  }

  const impit = new Impit({
    browser: "chrome",
    proxyUrl,
  });

  return async (url: string) => {
    const response = await impit.fetch(url, {
      headers: {
        "accept-language": "en-SG,en;q=0.9",
        "cache-control": "no-cache",
        pragma: "no-cache",
      },
    });

    if (!response.ok) {
      throw new SgCarMartHttpError(response.status, url);
    }

    return response.text();
  };
}

await Actor.init();

const input = ((await Actor.getInput()) ?? {}) as ActorInput;
const query = normalizeQuery(input);

if (!query.make || !query.model) {
  throw new Error("Both make and model are required.");
}

console.log("Running SGCarMart scrape", {
  make: query.make,
  model: query.model,
  sellerType: query.sellerType,
  variant: query.variant,
  year: query.year,
});

const fetchText = await buildFetchText((input.proxyCountryCode ?? "SG").trim() || "SG");
const options: SgCarMartScraperOptions = {
  fetchText,
  maxDetails: input.maxDetails,
  maxPages: input.maxPages,
  sourceId: "apify_actor",
  sourceLabel: "Custom SGCarMart actor via Apify",
  sourceWarning: "This path runs through an external Apify worker, so the first refresh can take a few seconds.",
  useCache: false,
};

const result = await fetchLiveListingsFromSgCarMart(query, options);
const output = {
  listings: result.listings,
  meta: result.meta,
  query,
};

console.log("Scrape completed", {
  candidateCount: result.meta.candidateCount,
  detailCount: result.meta.detailCount,
  pageCount: result.meta.pageCount,
});

await Actor.setValue("OUTPUT", output);
await Actor.pushData(output);
await Actor.exit();
