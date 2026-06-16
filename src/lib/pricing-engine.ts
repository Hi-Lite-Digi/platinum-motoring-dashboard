import {
  ARCHITECTURE_NOTES,
  HISTORICAL_DEALS,
  LISTINGS,
  QUERY_PRESETS,
  TREND_SERIES,
  WATCHLIST_SEEDS,
} from "@/lib/mock-data";
import type {
  ComparableListing,
  DashboardBootstrap,
  HistoricalDeal,
  Listing,
  MarketOverview,
  PricingQuery,
  PricingSource,
  PricingSnapshot,
  SellerType,
  VariantBreakdown,
} from "@/lib/types";
import { variantsMatch } from "@/lib/variant-normalization";

const DEFAULT_QUERY = QUERY_PRESETS[0].query;

export const EMPTY_QUERY: PricingQuery = {
  make: "",
  model: "",
  year: "",
  variant: "",
  sellerType: "all",
  maxMileageKm: 120000,
  maxOwners: 3,
  includeNearExpiry: false,
};

type PricingSnapshotOptions = {
  additionalNotes?: string[];
  source?: PricingSource;
  universeListings?: Listing[];
  useMockFallback?: boolean;
};

type ScopedListingsResult = {
  listings: Listing[];
  note: string | null;
};

const BODY_STYLE_MARKERS = [
  "cabriolet",
  "convertible",
  "roadster",
  "gran coupe",
  "coupe",
  "shooting brake",
  "wagon",
  "estate",
  "hatchback",
  "saloon",
  "sedan",
  "mpv",
  "suv",
  "van",
  "7 seater",
  "8 seater",
  "lwb",
  "swb",
] as const;

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function compact(value: string) {
  return normalize(value).replace(/\s+/g, "");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesModelText(sourceText: string, queryModel: string) {
  const source = normalize(sourceText);
  const query = normalize(queryModel);
  const compactSource = compact(sourceText);
  const compactQuery = compact(queryModel);

  if (!source || !query) {
    return false;
  }

  if (compactSource && compactQuery && (compactSource.includes(compactQuery) || compactQuery.includes(compactSource))) {
    return true;
  }

  const exactPhrasePattern = new RegExp(`(^|\\s)${escapeRegExp(query).replace(/\s+/g, "\\s+")}(\\s|$)`, "i");
  if (exactPhrasePattern.test(source)) {
    return true;
  }

  const queryTokens = query.split(/\s+/).filter(Boolean);
  if (queryTokens.length === 1) {
    const [token] = queryTokens;
    if ((token?.length ?? 0) <= 4 || /\d/.test(token ?? "")) {
      return source.split(/\s+/).some((sourceToken) => sourceToken === token);
    }
  }

  return source.includes(query) || query.includes(source);
}

function matchesStrictModelText(sourceText: string, queryModel: string) {
  const source = normalize(sourceText);
  const query = normalize(queryModel);
  const compactSource = compact(sourceText);
  const compactQuery = compact(queryModel);

  if (!source || !query) {
    return false;
  }

  if (compactSource && compactQuery && compactSource === compactQuery) {
    return true;
  }

  const exactPhrasePattern = new RegExp(`(^|\\s)${escapeRegExp(query).replace(/\s+/g, "\\s+")}(\\s|$)`, "i");
  if (exactPhrasePattern.test(source)) {
    return true;
  }

  const queryTokens = query.split(/\s+/).filter(Boolean);
  if (queryTokens.length === 1) {
    return source.split(/\s+/).some((sourceToken) => sourceToken === queryTokens[0]);
  }

  return false;
}

function modelKey(make: string, model: string) {
  return `${normalize(make)}_${normalize(model)}`;
}

function median(values: number[]) {
  if (!values.length) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]!;
}

function average(values: number[]) {
  if (!values.length) {
    return 0;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function roundToNearest(value: number, step: number) {
  return Math.round(value / step) * step;
}

function compareByDepreciationThenPrice(left: ComparableListing, right: ComparableListing) {
  return left.annualDepreciation - right.annualDepreciation || left.askingPrice - right.askingPrice;
}

function isFilteredAd(listing: Pick<Listing, "tag">) {
  return listing.tag === "star" || listing.tag === "spotlight";
}

function extractVariantMarkers(text: string) {
  const normalized = normalize(text);
  return BODY_STYLE_MARKERS.filter((marker) => normalized.includes(marker));
}

function depreciationFor(listing: Listing) {
  const coeYears = (listing.coeMonthsRemaining ?? 0) / 12;
  const rebate = listing.parfValue ?? 0;
  if (coeYears <= 0) {
    return Number.POSITIVE_INFINITY;
  }

  return (listing.askingPrice - rebate) / coeYears;
}

function matchesSellerType(listing: Listing, sellerType: SellerType) {
  return sellerType === "all" ? true : listing.sellerType === sellerType;
}

function hasDirectDepreciation(listing: Pick<Listing, "displayDepreciation">) {
  return Number.isFinite(listing.displayDepreciation) && Number(listing.displayDepreciation) > 0;
}

function hasComparableDepreciation(listing: Pick<Listing, "coeMonthsRemaining" | "displayDepreciation" | "parfValue">) {
  return hasDirectDepreciation(listing) || (listing.coeMonthsRemaining != null && listing.parfValue != null);
}

function isStructurallyComparable(listing: ComparableListing, query: PricingQuery) {
  if (!hasComparableDepreciation(listing)) {
    return false;
  }

  if (!query.includeNearExpiry && listing.coeMonthsRemaining != null && listing.coeMonthsRemaining < 12) {
    return false;
  }

  return true;
}

function variantOutlierReason(listing: ComparableListing, query: PricingQuery) {
  if (!query.variant.trim()) {
    return null;
  }

  const queryMarkers = extractVariantMarkers(query.variant);
  if (!queryMarkers.length) {
    return null;
  }

  const listingMarkers = extractVariantMarkers(listing.variant);
  if (!listingMarkers.length) {
    return null;
  }

  const conflictingMarker = listingMarkers.find((marker) => !queryMarkers.includes(marker));
  return conflictingMarker ? "Variant outlier removed" : null;
}

function matchesQuery(listing: Listing, query: PricingQuery) {
  const makeMatch = normalize(listing.make) === normalize(query.make);
  const modelMatch = matchesModelText(`${listing.model} ${listing.variant}`, query.model);
  const yearMatch = query.year === "" ? true : Math.abs(listing.year - query.year) <= 1;
  const variantMatch = query.variant ? variantsMatch(listing.variant, query.variant) : true;

  return makeMatch && modelMatch && yearMatch && variantMatch && matchesSellerType(listing, query.sellerType);
}

function scopeListingsByRegistrationYear(listings: Listing[], query: PricingQuery): ScopedListingsResult {
  const queryYear = query.year;
  if (queryYear === "") {
    return { listings, note: null };
  }

  const exactYearListings = listings.filter((listing) => listing.year === queryYear);
  if (exactYearListings.length >= 3) {
    return { listings: exactYearListings, note: null };
  }

  const nearbyYearListings = listings.filter((listing) => Math.abs(listing.year - queryYear) <= 1);
  if (exactYearListings.length > 0 && nearbyYearListings.length > exactYearListings.length) {
    return {
      listings: nearbyYearListings,
      note: `Only ${exactYearListings.length} listing${exactYearListings.length === 1 ? "" : "s"} matched the exact ${queryYear} registration year, so nearby registration years were added for context.`,
    };
  }

  if (exactYearListings.length > 0) {
    return { listings: exactYearListings, note: null };
  }

  if (nearbyYearListings.length > 0) {
    return {
      listings: nearbyYearListings,
      note: `No exact ${queryYear} registration-year listing was found, so nearby registration years were used.`,
    };
  }

  return { listings, note: null };
}

function findDatasetLabel(query: PricingQuery, listings: Listing[]) {
  const exactMatch = QUERY_PRESETS.find(
    (preset) =>
      normalize(preset.query.make) === normalize(query.make) &&
      normalize(preset.query.model) === normalize(query.model),
  );

  if (exactMatch) {
    return exactMatch.label;
  }

  if (query.make.trim() || query.model.trim()) {
    return [query.make, query.model].filter(Boolean).join(" ").trim();
  }

  const listing = listings[0];
  return listing ? `${listing.make} ${listing.model}` : `${query.make} ${query.model}`.trim();
}

function historicalDealsFor(listings: Listing[], query: PricingQuery) {
  const label = findDatasetLabel(query, listings);
  const fallbackKey = modelKey(query.make, query.model);

  const matches = HISTORICAL_DEALS.filter((deal) => {
    const key = modelKey(deal.make, deal.model);
    return key === fallbackKey || `${deal.make} ${deal.model}` === label;
  });

  if (matches.length) {
    return matches;
  }

  return HISTORICAL_DEALS.filter((deal) => modelKey(deal.make, deal.model) === modelKey(listings[0]?.make ?? "", listings[0]?.model ?? ""));
}

function trendSeriesFor(listings: Listing[], query: PricingQuery) {
  const key = modelKey(query.make, query.model);
  return TREND_SERIES[key] ?? TREND_SERIES[modelKey(listings[0]?.make ?? "", listings[0]?.model ?? "")];
}

function summarizeHistorical(deals: HistoricalDeal[]) {
  const medianPurchasePrice = median(deals.map((deal) => deal.purchasePrice));
  const averageMargin = average(deals.map((deal) => deal.grossMargin));
  const averageHoldingDays = average(deals.map((deal) => deal.holdingDays));

  const strongestSpec =
    deals
      .slice()
      .sort((left, right) => right.grossMargin - left.grossMargin || left.holdingDays - right.holdingDays)[0]
      ?.variant ?? "No historical data";

  return {
    units: deals.length,
    medianPurchasePrice,
    averageMargin,
    averageHoldingDays,
    strongestSpec,
  };
}

function variantBreakdown(listings: ComparableListing[]): VariantBreakdown[] {
  const groups = new Map<string, ComparableListing[]>();

  for (const listing of listings) {
    const bucket = groups.get(listing.variant) ?? [];
    bucket.push(listing);
    groups.set(listing.variant, bucket);
  }

  return [...groups.entries()]
    .map(([variant, variantListings]) => ({
      variant,
      count: variantListings.length,
      medianDepreciation: median(variantListings.map((listing) => listing.annualDepreciation)),
    }))
    .sort((left, right) => left.medianDepreciation - right.medianDepreciation);
}

function summarizeVelocity(core: ComparableListing[]) {
  const averageDaysLive = average(core.map((listing) => listing.daysLive));
  if (averageDaysLive <= 7) {
    return { velocity: "Fast" as const, averageDaysLive };
  }

  if (averageDaysLive <= 13) {
    return { velocity: "Balanced" as const, averageDaysLive };
  }

  return { velocity: "Slow" as const, averageDaysLive };
}

function summarizeCoe(core: ComparableListing[]) {
  const lowestMonths = Math.min(...core.map((listing) => listing.coeMonthsRemaining ?? Number.POSITIVE_INFINITY));

  if (lowestMonths <= 6) {
    return "Renewal risk. A core comparable is inside the 6-month COE window.";
  }

  if (lowestMonths <= 18) {
    return "Watchlist item. Some comparables are near COE decision territory.";
  }

  return "Stable. Core comparables have enough COE runway for a normal buy decision.";
}

function trendDelta(series: number[]) {
  if (series.length < 2) {
    return 0;
  }

  const first = series[0]!;
  const last = series[series.length - 1]!;
  return ((last - first) / first) * 100;
}

function buildNotes(query: PricingQuery, snapshot: PricingSnapshot) {
  const notes = [
    "Normal and Premium listings remain in the benchmark. Star and Spotlight ads are removed before any benchmark is calculated.",
    "Clean comparables are ranked by annual depreciation after star-ad, spotlight-ad, COE, and price-deviation filters are applied.",
  ];

  if (snapshot.source.warning) {
    notes.push(snapshot.source.warning);
  }

  if (query.sellerType !== "all") {
    notes.push(`Seller filter is set to ${query.sellerType} only, which narrows the market floor.`);
  }

  if (snapshot.recommendation.anomaly) {
    notes.push(snapshot.recommendation.anomaly);
  }

  if (snapshot.recommendation.confidence === "Low" || snapshot.recommendation.confidence === "Insufficient data") {
    notes.push("Confidence is soft here. Fredrick should verify variant fit and inspect the excluded rows before pricing aggressively.");
  }

  return notes;
}

function createMockSource(rawListingCount: number): PricingSource {
  return {
    id: "mock",
    label: "Seeded pilot dataset",
    isLive: false,
    rawListingCount,
    detail: "Using the seeded pilot dataset bundled with the dashboard.",
    warning: null,
  };
}

export function getEmptyPricingSnapshot(): PricingSnapshot {
  return {
    query: { ...EMPTY_QUERY },
    matchedDataset: "",
    asOf: new Date().toISOString(),
    source: {
      id: "mock",
      label: "No market search yet",
      isLive: false,
      rawListingCount: 0,
      detail: "Enter a make, model, and original registration year, or upload a vehicle document to search the market.",
      warning: null,
    },
    recommendation: {
      low: 0,
      high: 0,
      confidence: "Insufficient data",
      summary: "Enter a make, model, and original registration year, or upload a vehicle document to start pricing.",
      flags: [],
      medianAskingPrice: 0,
      medianDepreciation: 0,
      spreadPct: 0,
      cleanComparableCount: 0,
      anomaly: null,
    },
    comparables: {
      core: [],
      excluded: [],
    },
    signals: {
      velocity: "Balanced",
      averageDaysLive: 0,
      coeFlag: "COE notes appear after a market search.",
      trend7dPct: 0,
      trend30dPct: 0,
      sevenDaySeries: [],
      thirtyDaySeries: [],
    },
    historical: {
      units: 0,
      medianPurchasePrice: 0,
      averageMargin: 0,
      averageHoldingDays: 0,
      strongestSpec: "No historical data",
    },
    variants: [],
    notes: [],
  };
}

function filterComparableListings(
  listings: ComparableListing[],
  query: PricingQuery,
  medianAskingPrice: number,
  allowPriceDeviationExclusion: boolean,
) {
  return listings.map<ComparableListing>((listing) => {
    let exclusionReason: string | null = null;
    const priceDeviationPct =
      medianAskingPrice > 0 ? ((listing.askingPrice - medianAskingPrice) / medianAskingPrice) * 100 : 0;

    if (isFilteredAd(listing)) {
      exclusionReason = "Star or Spotlight ad removed";
    } else if (!hasComparableDepreciation(listing)) {
      exclusionReason = "Missing depreciation data";
    } else if (!query.includeNearExpiry && listing.coeMonthsRemaining != null && listing.coeMonthsRemaining < 12) {
      exclusionReason = "COE balance below 12 months";
    } else if (allowPriceDeviationExclusion && Math.abs(priceDeviationPct) > 20) {
      exclusionReason = "Asking price outside ±20% of market median";
    } else {
      exclusionReason = variantOutlierReason(listing, query);
    }

    return {
      ...listing,
      priceDeviationPct,
      exclusionReason,
    };
  });
}

export function normalizePricingQuery(query: Partial<PricingQuery>): PricingQuery {
  return {
    make: query.make?.trim() || DEFAULT_QUERY.make,
    model: query.model?.trim() || DEFAULT_QUERY.model,
    year: query.year === "" || query.year == null ? DEFAULT_QUERY.year : Number(query.year),
    variant: query.variant?.trim() ?? "",
    sellerType: query.sellerType ?? DEFAULT_QUERY.sellerType,
    maxMileageKm: Number.isFinite(query.maxMileageKm) ? Number(query.maxMileageKm) : DEFAULT_QUERY.maxMileageKm,
    maxOwners: Number.isFinite(query.maxOwners) ? Number(query.maxOwners) : DEFAULT_QUERY.maxOwners,
    includeNearExpiry: Boolean(query.includeNearExpiry),
  };
}

export function getPricingSnapshot(
  input: Partial<PricingQuery>,
  options: PricingSnapshotOptions = {},
): PricingSnapshot {
  const query = normalizePricingQuery(input);
  const universeListings = options.universeListings ?? LISTINGS;
  const matchedListings = universeListings.filter((listing) => matchesQuery(listing, query));
  const fallbackListings =
    matchedListings.length > 0
      ? matchedListings
      : universeListings.filter(
          (listing) =>
            normalize(listing.make) === normalize(query.make) &&
            matchesModelText(`${listing.model} ${listing.variant}`, query.model),
        );

  const workingListings =
    fallbackListings.length > 0
      ? fallbackListings
      : options.useMockFallback === false
        ? []
        : LISTINGS.filter((listing) => listing.make === DEFAULT_QUERY.make && listing.model === DEFAULT_QUERY.model);
  const scopedListings = scopeListingsByRegistrationYear(workingListings, query);
  const scopedUniverse = scopedListings.listings;
  const source = options.source ?? createMockSource(universeListings.length);

  const enriched = scopedUniverse.map<ComparableListing>((listing) => ({
    ...listing,
    annualDepreciation: listing.displayDepreciation ?? depreciationFor(listing),
    priceDeviationPct: 0,
    exclusionReason: null,
  }));

  const structuralPass = enriched.filter((listing) => !isFilteredAd(listing) && isStructurallyComparable(listing, query));

  const medianAskingPrice = median(structuralPass.map((listing) => listing.askingPrice));
  const initialFiltered = filterComparableListings(enriched, query, medianAskingPrice, true);
  const initialIncluded = initialFiltered.filter((listing) => listing.exclusionReason == null);
  const priceDeviationFallbackApplied = initialIncluded.length === 0 && structuralPass.length > 0;
  const filtered = priceDeviationFallbackApplied
    ? filterComparableListings(enriched, query, medianAskingPrice, false)
    : initialFiltered;

  const included = filtered.filter((listing) => listing.exclusionReason == null).sort(compareByDepreciationThenPrice);
  const excluded = filtered.filter((listing) => listing.exclusionReason != null).sort((left, right) => right.askingPrice - left.askingPrice);
  const variantOutlierCount = filtered.filter((listing) => listing.exclusionReason === "Variant outlier removed").length;

  const anomaly = null;

  const core = included;
  const coreDepreciation = core.map((listing) => listing.annualDepreciation);
  const corePrices = core.map((listing) => listing.askingPrice);

  const marketMedianDepreciation = median(coreDepreciation);
  const marketMedianAsking = median(corePrices);
  const spreadPct =
    corePrices.length >= 2 && marketMedianAsking > 0
      ? ((Math.max(...corePrices) - Math.min(...corePrices)) / marketMedianAsking) * 100
      : 0;

  const yearPriorityBaseline = core[0] ?? null;
  const visibleFloorCandidates = filtered
    .filter(
      (listing) =>
        !isFilteredAd(listing) &&
        hasComparableDepreciation(listing) &&
        variantOutlierReason(listing, query) == null &&
        matchesStrictModelText(`${listing.model} ${listing.variant}`, query.model),
    )
    .sort(compareByDepreciationThenPrice);

  const visibleFloorOverride =
    yearPriorityBaseline == null
      ? null
      : visibleFloorCandidates.find(
          (listing) =>
            listing.id !== yearPriorityBaseline.id &&
            listing.annualDepreciation <= yearPriorityBaseline.annualDepreciation &&
            listing.askingPrice <= yearPriorityBaseline.askingPrice,
        ) ?? null;

  const exactYearVisibleFloorCandidates =
    query.year === ""
      ? []
      : visibleFloorCandidates.filter((listing) => listing.year === query.year);
  const exactYearDepreciationFloor =
    query.year === "" || exactYearVisibleFloorCandidates.length < 3 ? null : (exactYearVisibleFloorCandidates[0] ?? null);

  const pricingAnchor = exactYearDepreciationFloor ?? visibleFloorOverride ?? yearPriorityBaseline;
  const benchmarkDepreciation = pricingAnchor?.annualDepreciation ?? marketMedianDepreciation;
  const benchmarkAsking = pricingAnchor?.askingPrice ?? marketMedianAsking;

  if (!core.length || benchmarkAsking === 0) {
    const emptySnapshot: PricingSnapshot = {
      query,
      matchedDataset: findDatasetLabel(query, workingListings),
      asOf: new Date().toISOString(),
      source,
      recommendation: {
        low: 0,
        high: 0,
        confidence: "Insufficient data",
        summary: "No clean live comparables were available for this query.",
        flags: [`${source.rawListingCount} raw listings were pulled from the current source.`],
        medianAskingPrice: 0,
        medianDepreciation: 0,
        spreadPct: 0,
        cleanComparableCount: 0,
        anomaly: null,
      },
      comparables: {
        core: [],
        excluded,
      },
      signals: {
        velocity: "Balanced",
        averageDaysLive: 0,
        coeFlag: "No clean comparables were returned, so COE sensitivity could not be scored.",
        trend7dPct: trendDelta(trendSeriesFor(workingListings, query)?.sevenDay ?? []),
        trend30dPct: trendDelta(trendSeriesFor(workingListings, query)?.thirtyDay ?? []),
        sevenDaySeries: trendSeriesFor(workingListings, query)?.sevenDay ?? [],
        thirtyDaySeries: trendSeriesFor(workingListings, query)?.thirtyDay ?? [],
      },
      historical: summarizeHistorical(historicalDealsFor(workingListings, query)),
      variants: [],
      notes: [],
    };

    emptySnapshot.notes = [
      ...buildNotes(query, emptySnapshot),
      ...(options.additionalNotes ?? []),
    ];
    return emptySnapshot;
  }

  const confidence =
    core.length < 2
      ? "Insufficient data"
      : core.length >= 5 && spreadPct <= 7
        ? "High"
        : core.length >= 3 && spreadPct <= 13
          ? "Medium"
          : "Low";

  const { velocity, averageDaysLive } = summarizeVelocity(core.length ? core : included.slice(0, 3));
  const historical = summarizeHistorical(historicalDealsFor(workingListings, query));

  const marketCompression = velocity === "Fast" ? 0.01 : velocity === "Balanced" ? 0.006 : 0.002;
  const confidenceDiscount =
    confidence === "High" ? 0.055 : confidence === "Medium" ? 0.065 : confidence === "Low" ? 0.078 : 0.1;
  const historicalAnchor = historical.medianPurchasePrice || benchmarkAsking * 0.92;
  const minimumRangeWidth =
    confidence === "High" ? 1500 : confidence === "Medium" ? 2500 : confidence === "Low" ? 4000 : 5000;

  const high = roundToNearest(
    pricingAnchor
      ? benchmarkAsking * 0.965
      : Math.min(benchmarkAsking * (1 - confidenceDiscount + marketCompression), benchmarkAsking * 0.965),
    500,
  );
  const low = roundToNearest(
    pricingAnchor
      ? high - minimumRangeWidth
      : Math.min(high - minimumRangeWidth, historicalAnchor * (velocity === "Fast" ? 1.01 : 0.995)),
    500,
  );

  const flags = [
    `${core.length} clean comparables made the final pool.`,
    velocity === "Fast"
      ? "Market velocity is fast, so negotiation room is tighter than usual."
      : velocity === "Balanced"
        ? "Market velocity is balanced, so a normal negotiation buffer still exists."
        : "Market velocity is slower, so there is room to lean lower on the buy side.",
  ];

  if (spreadPct > 10) {
    flags.push("Comparable spread is wide, so variant fit matters more than the median alone.");
  }

  if (query.variant) {
    flags.push(`Variant check is active for "${query.variant}".`);
  }

  if (variantOutlierCount > 0) {
    flags.push(`${variantOutlierCount} variant outlier${variantOutlierCount === 1 ? "" : "s"} were removed before ranking.`);
  }

  if (exactYearDepreciationFloor) {
    flags.push(
      exactYearDepreciationFloor.exclusionReason
        ? `The exact registration-year lowest-depreciation listing is setting the benchmark even though it sits outside the clean pool (${exactYearDepreciationFloor.exclusionReason.toLowerCase()}).`
        : "The exact registration-year lowest-depreciation listing is setting the benchmark here.",
    );
  } else if (visibleFloorOverride) {
    flags.push(
      visibleFloorOverride.exclusionReason
        ? `A visible listing is setting the floor even though it sits outside the clean pool (${visibleFloorOverride.exclusionReason.toLowerCase()}).`
        : "A visible listing that is both cheaper and lower-depreciation is setting the floor here.",
    );
  } else if (pricingAnchor) {
    flags.push("Lowest-depreciation listing is setting the benchmark here.");
  }

  if (scopedListings.note) {
    flags.push(scopedListings.note);
  }

  if (priceDeviationFallbackApplied) {
    flags.push("Ask spread was wide, so the visible depreciation floor was kept instead of zeroing the market.");
  }

  const summary =
    confidence === "High"
      ? "Tight comparable set with enough depth to support a confident same-day buy decision."
      : confidence === "Medium"
        ? "Usable benchmark, but the spread is wide enough that Fredrick should inspect trim and seller context."
        : confidence === "Low"
          ? "The agent can frame the market, but this result still needs manual judgment before a hard offer."
          : "Too few clean comparables to price this model safely from the agent alone.";

  const snapshot: PricingSnapshot = {
    query,
    matchedDataset: findDatasetLabel(query, workingListings),
    asOf: new Date().toISOString(),
    source,
    recommendation: {
      low: Math.max(low, 0),
      high: Math.max(high, low + 1000),
      confidence,
      summary,
      flags,
      medianAskingPrice: benchmarkAsking,
      medianDepreciation: benchmarkDepreciation,
      spreadPct,
      cleanComparableCount: core.length,
      anomaly,
    },
    comparables: {
      core,
      excluded,
    },
    signals: {
      velocity,
      averageDaysLive,
      coeFlag: summarizeCoe(core.length ? core : included.slice(0, 2)),
      trend7dPct: trendDelta(trendSeriesFor(workingListings, query)?.sevenDay ?? []),
      trend30dPct: trendDelta(trendSeriesFor(workingListings, query)?.thirtyDay ?? []),
      sevenDaySeries: trendSeriesFor(workingListings, query)?.sevenDay ?? [],
      thirtyDaySeries: trendSeriesFor(workingListings, query)?.thirtyDay ?? [],
    },
    historical,
    variants: variantBreakdown(filtered.filter((listing) => listing.exclusionReason == null)),
    notes: [],
  };

  snapshot.notes = [...buildNotes(query, snapshot), ...(options.additionalNotes ?? [])];
  return snapshot;
}

export function getMarketOverview(): MarketOverview {
  return {
    dailyVolume: 100,
    modelsTracked: new Set(LISTINGS.map((listing) => modelKey(listing.make, listing.model))).size,
    historicalDeals: HISTORICAL_DEALS.length,
    averageMargin: average(HISTORICAL_DEALS.map((deal) => deal.grossMargin)),
    watchlistModels: WATCHLIST_SEEDS.length,
  };
}

export function getDashboardBootstrap(): DashboardBootstrap {
  return {
    initialSnapshot: getEmptyPricingSnapshot(),
    presets: QUERY_PRESETS,
    watchlistSeeds: WATCHLIST_SEEDS,
    architectureNotes: ARCHITECTURE_NOTES,
    overview: getMarketOverview(),
    livePricingConfigured: false,
  };
}
