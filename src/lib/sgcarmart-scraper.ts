import type { Listing, ListingTag, PricingQuery, PricingSource } from "./types";
import { extractVariantSearchHints, variantsMatch } from "./variant-normalization";

type ListingSummary = {
  aid: number;
  carModel: string;
  coeLeft: string | null;
  depreciation: number | null;
  firstRegistrationDate: string | null;
  link: string;
  make: string;
  mileageKm: number | null;
  model: string;
  owners: number | null;
  price: number | null;
  registrationDate: string | null;
};

export type SgCarMartScrapeMeta = {
  candidateCount: number;
  detailCount: number;
  fetchedAt: string;
  pageCount: number;
  partialNote: string | null;
  totalMatches: number | null;
};

export type LiveScrapeResult = {
  listings: Listing[];
  meta: SgCarMartScrapeMeta;
  source: PricingSource;
};

type CacheEntry = {
  createdAt: number;
  value: LiveScrapeResult;
};

export class SgCarMartHttpError extends Error {
  status: number;
  url: string;

  constructor(status: number, url: string) {
    super(`SGCarMart returned ${status} for ${url}.`);
    this.name = "SgCarMartHttpError";
    this.status = status;
    this.url = url;
  }
}

const BASE_URL = "https://www.sgcarmart.com";
const DEFAULT_CACHE_TTL_MS = 180_000;
const DEFAULT_MAX_DETAILS = 200;
const DEFAULT_MAX_PAGES = 5;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DETAIL_CONCURRENCY = 8;
const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};
const REQUEST_HEADERS = {
  "accept-language": "en-SG,en;q=0.9",
  "cache-control": "no-cache",
  pragma: "no-cache",
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
};
const SEARCH_MODEL_LABELS: Record<string, Record<string, string>> = {
  BMW: {
    "216i": "2 Series 216i",
    "218i": "2 Series 218i",
    "318i": "3 Series 318i",
    "320i": "3 Series 320i",
    "330i": "3 Series 330i",
    "420i": "4 Series 420i",
    "520i": "5 Series 520i",
    "530i": "5 Series 530i",
    "740Li": "7 Series 740Li",
  },
  "Mercedes-Benz": {
    A180: "A-Class A180",
    A200: "A-Class A200",
    A250: "A-Class A250",
    B180: "B-Class B180",
    B200: "B-Class B200",
    C160: "C-Class C160",
    C180: "C-Class C180",
    C200: "C-Class C200",
    C250: "C-Class C250",
    C300: "C-Class C300",
    C43: "C-Class C43",
    CLA180: "CLA-Class CLA180",
    CLA200: "CLA-Class CLA200",
    CLA250: "CLA-Class CLA250",
    CLS350: "CLS-Class CLS350",
    E180: "E-Class E180",
    E200: "E-Class E200",
    E250: "E-Class E250",
    E300: "E-Class E300",
    E53: "E-Class E53",
    GLA180: "GLA-Class GLA180",
    GLA200: "GLA-Class GLA200",
    GLA250: "GLA-Class GLA250",
    GLB180: "GLB-Class GLB180",
    GLB200: "GLB-Class GLB200",
    GLC200: "GLC-Class GLC200",
    GLC250: "GLC-Class GLC250",
    GLC300: "GLC-Class GLC300",
    GLC350e: "GLC-Class GLC350e",
    GLC43: "GLC-Class GLC43",
    GLE250d: "GLE-Class GLE250d",
    GLE400: "GLE-Class GLE400",
    GLE450: "GLE-Class GLE450",
    S450: "S-Class S450",
    V250: "V-Class V250",
  },
};

export type SgCarMartScraperOptions = {
  cacheTtlMs?: number;
  fetchText?: (url: string) => Promise<string>;
  maxDetails?: number;
  maxPages?: number;
  sourceId?: PricingSource["id"];
  sourceLabel?: string;
  sourceWarning?: string | null;
  useCache?: boolean;
};

declare global {
  var __sgcarmartPricingCache: Map<string, CacheEntry> | undefined;
}

function getCache() {
  globalThis.__sgcarmartPricingCache ??= new Map<string, CacheEntry>();
  return globalThis.__sgcarmartPricingCache;
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function compact(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function getEnvNumber(name: string, fallback: number) {
  const value = process.env[name];
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function getCacheTtlMs(options?: SgCarMartScraperOptions) {
  if (options?.cacheTtlMs != null) {
    return options.cacheTtlMs;
  }

  return getEnvNumber("SGCARMART_CACHE_TTL_MS", DEFAULT_CACHE_TTL_MS);
}

function getMaxPages(options?: SgCarMartScraperOptions) {
  if (options?.maxPages != null) {
    return Math.max(1, options.maxPages);
  }

  return Math.max(1, getEnvNumber("SGCARMART_MAX_PAGES", DEFAULT_MAX_PAGES));
}

function getMaxDetails(options?: SgCarMartScraperOptions) {
  if (options?.maxDetails != null) {
    return Math.max(6, options.maxDetails);
  }

  return Math.max(6, getEnvNumber("SGCARMART_MAX_DETAILS", DEFAULT_MAX_DETAILS));
}

function parseDate(value?: string | null) {
  if (!value) {
    return null;
  }

  const direct = new Date(value);
  if (!Number.isNaN(direct.getTime())) {
    return direct;
  }

  const match = value.trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!match) {
    return null;
  }

  const [, dayRaw, monthRaw, yearRaw] = match;
  const monthIndex = MONTH_INDEX[monthRaw.toLowerCase()];
  if (monthIndex == null) {
    return null;
  }

  return new Date(Date.UTC(Number(yearRaw), monthIndex, Number(dayRaw), 12, 0, 0));
}

function toNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  const cleaned = value.replace(/[^0-9.-]+/g, "");
  if (!cleaned) {
    return null;
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseOwnerCount(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  const match = value.match(/\d+/);
  return match ? Number(match[0]) : null;
}

function parseMileageKm(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  const match = value.match(/([\d,]+)\s*km/i);
  if (!match) {
    return toNumber(value);
  }

  return Number(match[1].replace(/,/g, ""));
}

function parseCoeMonths(value?: string | null) {
  if (!value) {
    return null;
  }

  const years = Number(value.match(/(\d+)\s*yrs?/i)?.[1] ?? 0);
  const months = Number(value.match(/(\d+)\s*mths?/i)?.[1] ?? 0);
  const days = Number(value.match(/(\d+)\s*days?/i)?.[1] ?? 0);
  const totalMonths = years * 12 + months + Math.round(days / 30);
  return totalMonths > 0 ? totalMonths : null;
}

function extractVariant(carModel: string | undefined, make: string, model: string) {
  if (!carModel) {
    return model;
  }

  const makePattern = new RegExp(`^${make.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`, "i");
  const withoutMake = carModel.replace(makePattern, "").trim();
  const modelTokens = model
    .split(/\s+/)
    .map((token) => compact(token))
    .filter(Boolean);
  const words = withoutMake.split(/\s+/).filter(Boolean);
  const compactWords = words.map((word) => compact(word));

  if (modelTokens.length === 1) {
    const token = modelTokens[0]!;
    const index = compactWords.findIndex((word) => word === token || word.endsWith(token) || token.endsWith(word));
    if (index >= 0) {
      return words.slice(index + 1).join(" ").trim() || withoutMake;
    }
  }

  if (modelTokens.length > 1) {
    for (let index = 0; index <= compactWords.length - modelTokens.length; index += 1) {
      const slice = compactWords.slice(index, index + modelTokens.length);
      const matches = slice.every((word, offset) => word === modelTokens[offset]);
      if (matches) {
        return words.slice(index + modelTokens.length).join(" ").trim() || withoutMake;
      }
    }
  }

  return withoutMake || carModel.trim();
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

function matchesVariantText(sourceText: string, variant: string) {
  if (!variant.trim()) {
    return true;
  }

  return variantsMatch(sourceText, variant);
}

function parseListingTag(
  adTypeText: { desktop?: { text?: string | null }; mobile?: { text?: string | null } } | null,
  detailData: { category?: string | null; is_spotlight?: boolean; is_starad?: boolean } | null,
): ListingTag {
  if (detailData?.is_spotlight) {
    return "spotlight";
  }

  if (detailData?.is_starad) {
    return "star";
  }

  const text = `${adTypeText?.desktop?.text ?? ""} ${adTypeText?.mobile?.text ?? ""} ${detailData?.category ?? ""}`.toLowerCase();
  if (text.includes("premium")) {
    return "premium";
  }

  return "organic";
}

function isSgCarMartScraperEnabled() {
  return process.env.SGCARMART_SCRAPER_ENABLED !== "false";
}

function buildSearchText(query: PricingQuery) {
  const searchModel = buildSearchModelText(query);
  const uniqueHints = extractVariantSearchHints(query.variant).slice(0, 3);

  return [query.make, searchModel, ...uniqueHints].filter(Boolean).join(" ");
}

function buildBroadSearchText(query: PricingQuery) {
  const searchModel = buildSearchModelText(query);
  return [query.make, searchModel].filter(Boolean).join(" ");
}

function buildSearchModelText(query: PricingQuery) {
  const compactModel = compact(query.model);
  const preferredLabel = SEARCH_MODEL_LABELS[query.make]?.[query.model];

  if (preferredLabel) {
    return preferredLabel;
  }

  return /[-/]/.test(query.model) && compactModel.length <= 8 ? compactModel.toUpperCase() : query.model;
}

function buildListingPageUrl(query: PricingQuery, page: number, searchText = buildSearchText(query)) {
  const searchParams = new URLSearchParams({
    avl: "a",
    ord: "DEP_ASC",
    q: searchText,
  });

  if (query.year !== "") {
    searchParams.set("fr", String(Math.max(1980, query.year - 1)));
    searchParams.set("to", String(query.year + 1));
  }

  if (query.sellerType === "private") {
    searchParams.set("cat", "3");
  }

  if (page > 1) {
    searchParams.set("page", String(page));
  }

  return `${BASE_URL}/used-cars/listing?${searchParams.toString()}`;
}

async function fetchListingPageResults(
  query: PricingQuery,
  searchText: string,
  maxPages: number,
  fetchText: (url: string) => Promise<string>,
) {
  const pageUrls = Array.from({ length: maxPages }, (_, index) => buildListingPageUrl(query, index + 1, searchText));
  const pageResults: Array<{ flightText: string; totalMatches: number | null }> = [];
  const partialNotes: string[] = [];

  for (const [index, url] of pageUrls.entries()) {
    try {
      const html = await fetchText(url);
      pageResults.push({
        flightText: decodeNextFlightText(html),
        totalMatches: extractTotalMatches(html),
      });
    } catch (error) {
      if (!(error instanceof SgCarMartHttpError) || index === 0) {
        throw error;
      }

      if (error.status === 403 || error.status === 429) {
        partialNotes.push(`SGCarMart blocked result page ${index + 1}, so the live scrape used the pages fetched before that block.`);
        break;
      }

      throw error;
    }
  }

  return { pageResults, partialNotes };
}

async function defaultFetchText(url: string) {
  const response = await fetch(url, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new SgCarMartHttpError(response.status, url);
  }

  return response.text();
}

function decodeNextFlightText(html: string) {
  const segments = [...html.matchAll(/<script>self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)<\/script>/g)];
  return segments
    .map((match) => {
      try {
        return JSON.parse(`"${match[1]}"`) as string;
      } catch {
        return "";
      }
    })
    .join("");
}

function extractBalancedBlock(text: string, startIndex: number) {
  const opening = text[startIndex];
  const closing = opening === "{" ? "}" : "]";
  let depth = 0;
  let escaped = false;
  let inString = false;

  for (let index = startIndex; index < text.length; index += 1) {
    const character = text[index];
    if (!character) {
      continue;
    }

    if (escaped) {
      escaped = false;
      continue;
    }

    if (character === "\\") {
      escaped = true;
      continue;
    }

    if (character === "\"") {
      inString = !inString;
      continue;
    }

    if (inString) {
      continue;
    }

    if (character === opening) {
      depth += 1;
    } else if (character === closing) {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIndex, index + 1);
      }
    }
  }

  return null;
}

function extractObjectAfterMarker<T>(text: string, marker: string) {
  const markerIndex = text.indexOf(marker);
  if (markerIndex === -1) {
    return null;
  }

  const startIndex = text.indexOf("{", markerIndex + marker.length);
  if (startIndex === -1) {
    return null;
  }

  const block = extractBalancedBlock(text, startIndex);
  if (!block) {
    return null;
  }

  try {
    return JSON.parse(block) as T;
  } catch {
    return null;
  }
}

function extractTotalMatches(html: string) {
  const titleMatch = html.match(/<title>([\d,]+)\s+Used\b/i);
  return titleMatch ? Number(titleMatch[1].replace(/,/g, "")) : null;
}

function isListingSummaryShape(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") {
    return false;
  }

  const summary = value as Record<string, unknown>;
  return (
    typeof summary.id === "number" &&
    typeof summary.link === "string" &&
    summary.link.includes("/used-cars/info/") &&
    typeof summary.car_model === "string" &&
    typeof summary.make === "string" &&
    typeof summary.model === "string"
  );
}

function extractListingSummaries(flightText: string) {
  const summaries = new Map<number, ListingSummary>();
  let cursor = 0;

  while (cursor < flightText.length) {
    const startIndex = flightText.indexOf("{\"id\":", cursor);
    if (startIndex === -1) {
      break;
    }

    const block = extractBalancedBlock(flightText, startIndex);
    cursor = startIndex + 1;

    if (!block) {
      continue;
    }

    try {
      const parsed = JSON.parse(block) as unknown;
      if (!isListingSummaryShape(parsed)) {
        continue;
      }

      summaries.set(parsed.id as number, {
        aid: parsed.id as number,
        carModel: String(parsed.car_model),
        coeLeft: typeof parsed.coeLeft === "string" ? parsed.coeLeft : null,
        depreciation: toNumber(parsed.depreciation),
        firstRegistrationDate: typeof parsed.first_registration_date === "string" ? parsed.first_registration_date : null,
        link: String(parsed.link),
        make: String(parsed.make),
        mileageKm: parseMileageKm(parsed.mileage),
        model: String(parsed.model),
        owners: parseOwnerCount(parsed.owners),
        price: toNumber(parsed.price),
        registrationDate: typeof parsed.registration_date === "string" ? parsed.registration_date : null,
      });
    } catch {
      continue;
    }
  }

  return [...summaries.values()];
}

function matchesModelSummary(summary: ListingSummary, query: PricingQuery) {
  const makeMatch = normalize(summary.make) === normalize(query.make);
  const summaryText = `${summary.make} ${summary.model} ${summary.carModel}`;
  const modelMatch = matchesModelText(summaryText, query.model);
  return makeMatch && modelMatch;
}

function summaryRank(summary: ListingSummary, query: PricingQuery) {
  const registrationYear =
    parseDate(summary.firstRegistrationDate)?.getUTCFullYear() ?? parseDate(summary.registrationDate)?.getUTCFullYear() ?? 0;
  const yearGap = query.year === "" ? 0 : Math.abs(registrationYear - query.year);
  const variantPenalty = query.variant && !matchesVariantText(summary.carModel, query.variant) ? 10 : 0;
  return (
    yearGap * 100_000 +
    variantPenalty * 10_000 +
    (summary.depreciation ?? 999_999) * 10 +
    (summary.price ?? 999_999)
  );
}

async function mapWithConcurrency<T, TResult>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<TResult>,
) {
  const results = new Array<TResult>(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]!, index);
    }
  });

  await Promise.all(runners);
  return results;
}

function parseSellerType(
  pageData: { ad_type_text?: { desktop?: { text?: string | null } } | null } | null,
  sellerData: { isDirectOwner?: number | boolean | null } | null,
  infoData: { dealer?: string | null } | null,
) {
  const text = `${pageData?.ad_type_text?.desktop?.text ?? ""} ${infoData?.dealer ?? ""}`.toLowerCase();
  if (sellerData?.isDirectOwner || text.includes("direct owner")) {
    return "private" as const;
  }

  return "dealer" as const;
}

function parseDealerName(
  sellerType: "dealer" | "private",
  dealerData: { dealer_name?: string | null } | null,
  sellerData: {
    contact_info?: Array<{ contact_person?: string | null }> | null;
    dealer_name?: string | null;
  } | null,
  infoData: { dealer?: string | null } | null,
) {
  if (sellerType === "private") {
    return (
      sellerData?.contact_info?.[0]?.contact_person?.trim() ||
      sellerData?.dealer_name?.trim() ||
      infoData?.dealer?.trim() ||
      "Direct Owner"
    );
  }

  return dealerData?.dealer_name?.trim() || infoData?.dealer?.trim() || "Unknown dealer";
}

function parseDaysLive(detailData: { posted_on?: string | null; updated_on?: string | null } | null) {
  const basis = parseDate(detailData?.posted_on) ?? parseDate(detailData?.updated_on) ?? new Date();
  const diffMs = Date.now() - basis.getTime();
  return Math.max(1, Math.round(diffMs / 86_400_000));
}

async function fetchListingDetail(
  summary: ListingSummary,
  query: PricingQuery,
  fetchText: (url: string) => Promise<string>,
): Promise<Listing> {
  const html = await fetchText(summary.link);
  const flightText = decodeNextFlightText(html);

  const detailData = extractObjectAfterMarker<{
    car_model?: string;
    category?: string | null;
    dereg_value?: string | null;
    features?: string | null;
    fuel_type?: string | null;
    is_spotlight?: boolean;
    is_starad?: boolean;
    manufactured?: number | string | null;
    mileage?: string | null;
    owners?: string | null;
    posted_on?: string | null;
    reg_date?: string | null;
    updated_on?: string | null;
  }>(flightText, "\"ucInfoDetailData\":{\"success\":true,\"data\":");

  const pageData =
    extractObjectAfterMarker<{
      ad_type_text?: { desktop?: { text?: string | null }; mobile?: { text?: string | null } } | null;
      coe_left?: string | null;
      link?: string | null;
      mileage?: string | null;
      owner?: string | null;
      price?: string | null;
    }>(flightText, "\"ucInfoPageData\":{\"success\":true,\"data\":") ??
    extractObjectAfterMarker<{
      ad_type_text?: { desktop?: { text?: string | null }; mobile?: { text?: string | null } } | null;
      coe_left?: string | null;
      link?: string | null;
      mileage?: string | null;
      owner?: string | null;
      price?: string | null;
    }>(flightText, "\"ucInfoDetailTopData\":{\"success\":true,\"data\":");

  const sellerData = extractObjectAfterMarker<{
    contact_info?: Array<{ contact_person?: string | null }> | null;
    dealer_name?: string | null;
    isDirectOwner?: number | boolean | null;
  }>(flightText, "\"sellerData\":{\"success\":true,\"data\":");

  const dealerData = extractObjectAfterMarker<{ dealer_name?: string | null }>(
    flightText,
    "\"dealerData\":{\"success\":true,\"data\":",
  );

  const infoData = extractObjectAfterMarker<{
    aid?: number;
    dealer?: string | null;
    info_url?: string | null;
    make?: string | null;
    model?: string | null;
    year?: number | string | null;
  }>(flightText, "\"infoUrlData\":{\"aid\":");

  const make = infoData?.make?.trim() || summary.make || query.make.trim();
  const model = infoData?.model?.trim() || summary.model || query.model.trim();
  const carModel = detailData?.car_model?.trim() || summary.carModel;
  const sellerType = parseSellerType(pageData, sellerData, infoData);
  const listingUrl = pageData?.link?.trim() || summary.link;
  const year =
    parseDate(detailData?.reg_date)?.getUTCFullYear() ??
    parseDate(summary.firstRegistrationDate)?.getUTCFullYear() ??
    parseDate(summary.registrationDate)?.getUTCFullYear() ??
    toNumber(infoData?.year) ??
    toNumber(detailData?.manufactured) ??
    new Date().getUTCFullYear();

  return {
    id: String(infoData?.aid ?? summary.aid),
    listingUrl,
    make,
    model,
    year,
    variant: extractVariant(carModel, make, model),
    sellerType,
    tag: parseListingTag(pageData?.ad_type_text ?? null, detailData ?? null),
    askingPrice: toNumber(pageData?.price) ?? summary.price ?? 0,
    displayDepreciation: summary.depreciation,
    mileageKm: parseMileageKm(detailData?.mileage) ?? parseMileageKm(pageData?.mileage) ?? summary.mileageKm,
    owners: parseOwnerCount(detailData?.owners) ?? parseOwnerCount(pageData?.owner) ?? summary.owners,
    coeMonthsRemaining: parseCoeMonths(pageData?.coe_left) ?? parseCoeMonths(summary.coeLeft),
    parfValue: toNumber(detailData?.dereg_value),
    daysLive: parseDaysLive(detailData ?? null),
    dealerName: parseDealerName(sellerType, dealerData ?? null, sellerData ?? null, infoData ?? null),
    listedAt: (parseDate(detailData?.updated_on) ?? parseDate(detailData?.posted_on) ?? new Date()).toISOString(),
  } satisfies Listing;
}

function createSummaryFallbackListing(summary: ListingSummary, query: PricingQuery): Listing {
  const make = summary.make || query.make.trim();
  const model = summary.model || query.model.trim();
  const carModel = summary.carModel || `${make} ${model}`.trim();
  const year =
    parseDate(summary.firstRegistrationDate)?.getUTCFullYear() ??
    parseDate(summary.registrationDate)?.getUTCFullYear() ??
    (query.year === "" ? new Date().getUTCFullYear() : query.year);

  return {
    id: String(summary.aid),
    listingUrl: summary.link,
    make,
    model,
    year,
    variant: extractVariant(carModel, make, model),
    sellerType: "dealer",
    tag: "organic",
    askingPrice: summary.price ?? 0,
    displayDepreciation: summary.depreciation,
    mileageKm: summary.mileageKm,
    owners: summary.owners,
    coeMonthsRemaining: parseCoeMonths(summary.coeLeft),
    parfValue: null,
    daysLive: 14,
    dealerName: "SGCarMart listing",
    listedAt: new Date().toISOString(),
  } satisfies Listing;
}

function createLiveSource(
  query: PricingQuery,
  listings: Listing[],
  pageCount: number,
  fetchedCandidates: number,
  totalMatches: number | null,
  cachedAgeMs?: number,
  partialNote?: string,
  options?: Pick<SgCarMartScraperOptions, "sourceId" | "sourceLabel" | "sourceWarning">,
): PricingSource {
  const searchLabel = [query.make, query.model, query.variant].filter(Boolean).join(" ");
  const cacheSuffix =
    cachedAgeMs == null ? "" : ` Cached ${Math.max(1, Math.round(cachedAgeMs / 1000))}s ago to reduce repeated site hits.`;

  return {
    id: options?.sourceId ?? "sgcarmart_scraper",
    label: options?.sourceLabel ?? "Direct SGCarMart scraper",
    isLive: true,
    rawListingCount: fetchedCandidates,
    detail: `Live SGCarMart scrape for ${searchLabel} across ${pageCount} result page${pageCount === 1 ? "" : "s"} and ${listings.length} hydrated listing detail${listings.length === 1 ? "" : "s"}.${
      totalMatches ? ` SGCarMart reported about ${totalMatches.toLocaleString("en-SG")} total matches for this search.` : ""
    }${partialNote ? ` ${partialNote}` : ""}${cacheSuffix}`,
    warning:
      options?.sourceWarning ??
      "This path is rate-limited and short-cached inside the dashboard, so the first cold refresh can take up to a minute.",
  };
}

export function isSgCarMartLivePricingConfigured() {
  return isSgCarMartScraperEnabled();
}

export async function fetchLiveListingsFromSgCarMart(
  query: PricingQuery,
  options: SgCarMartScraperOptions = {},
): Promise<LiveScrapeResult> {
  const cacheKey = JSON.stringify(query);
  const cache = getCache();
  const now = Date.now();
  const existing = cache.get(cacheKey);
  const useCache = options.useCache ?? true;
  const cacheTtlMs = getCacheTtlMs(options);
  const maxPages = getMaxPages(options);
  const maxDetails = getMaxDetails(options);
  const fetchText = options.fetchText ?? defaultFetchText;

  if (useCache && existing && now - existing.createdAt < cacheTtlMs) {
    return {
      listings: existing.value.listings,
      meta: {
        ...existing.value.meta,
        fetchedAt: new Date(existing.createdAt).toISOString(),
      },
      source: createLiveSource(
        query,
        existing.value.listings,
        existing.value.meta.pageCount,
        existing.value.source.rawListingCount,
        existing.value.meta.totalMatches,
        now - existing.createdAt,
        undefined,
        options,
      ),
    };
  }

  const primarySearchText = buildSearchText(query);
  const broadSearchText = buildBroadSearchText(query);
  const primarySearch = await fetchListingPageResults(query, primarySearchText, maxPages, fetchText);
  let pageResults = primarySearch.pageResults;
  const partialNotes: string[] = [...primarySearch.partialNotes];
  let totalMatches = pageResults.find((entry) => entry.totalMatches != null)?.totalMatches ?? null;
  let summaries = pageResults.flatMap((entry) => extractListingSummaries(entry.flightText));
  let uniqueSummaries = [...new Map(summaries.map((summary) => [summary.aid, summary])).values()];
  let relevantSummaries = uniqueSummaries
    .filter((summary) => matchesModelSummary(summary, query))
    .sort((left, right) => summaryRank(left, query) - summaryRank(right, query))
    .slice(0, maxDetails);

  if (!relevantSummaries.length && query.variant.trim() && broadSearchText !== primarySearchText) {
    const broadSearch = await fetchListingPageResults(query, broadSearchText, maxPages, fetchText);
    pageResults = broadSearch.pageResults;
    partialNotes.splice(0, partialNotes.length, ...broadSearch.partialNotes);
    partialNotes.push("The exact trim search returned no live SGCarMart results, so the search widened to the same make and model.");
    totalMatches = pageResults.find((entry) => entry.totalMatches != null)?.totalMatches ?? null;
    summaries = pageResults.flatMap((entry) => extractListingSummaries(entry.flightText));
    uniqueSummaries = [...new Map(summaries.map((summary) => [summary.aid, summary])).values()];
    relevantSummaries = uniqueSummaries
      .filter((summary) => matchesModelSummary(summary, query))
      .sort((left, right) => summaryRank(left, query) - summaryRank(right, query))
      .slice(0, maxDetails);
  }

  if (!relevantSummaries.length) {
    const result = {
      listings: [],
      meta: {
        candidateCount: uniqueSummaries.length,
        detailCount: 0,
        fetchedAt: new Date(now).toISOString(),
        pageCount: pageResults.length,
        partialNote: "No live SGCarMart listings matched this make and model during this refresh.",
        totalMatches,
      },
      source: createLiveSource(
        query,
        [],
        pageResults.length,
        uniqueSummaries.length,
        totalMatches,
        undefined,
        "No live SGCarMart listings matched this make and model during this refresh.",
        options,
      ),
    } satisfies LiveScrapeResult;

    if (useCache) {
      cache.set(cacheKey, {
        createdAt: now,
        value: result,
      });
    }

    return result;
  }

  const detailedListings = await mapWithConcurrency(relevantSummaries, DETAIL_CONCURRENCY, async (summary) => {
    try {
      return await fetchListingDetail(summary, query, fetchText);
    } catch (error) {
      if (error instanceof SgCarMartHttpError && (error.status === 403 || error.status === 429)) {
        partialNotes.push(`A listing detail page was blocked by SGCarMart and skipped during this refresh.`);
        return null;
      }

      throw error;
    }
  });

  const parsedListings = detailedListings.filter((listing): listing is Listing => listing != null);
  const hydratedIds = new Set(parsedListings.map((listing) => listing.id));
  const parsedOrFallbackListings = [
    ...parsedListings,
    ...relevantSummaries
      .filter((summary) => !hydratedIds.has(String(summary.aid)))
      .map((summary) => createSummaryFallbackListing(summary, query)),
  ];
  const modelListings = parsedOrFallbackListings.filter((listing) => {
    const makeMatch = normalize(listing.make) === normalize(query.make);
    const modelMatch = matchesModelText(`${listing.model} ${listing.variant}`, query.model);
    const sellerMatch = query.sellerType === "all" ? true : listing.sellerType === query.sellerType;

    return makeMatch && modelMatch && sellerMatch;
  });
  const exactListings = modelListings.filter((listing) => {
    const yearMatch = query.year === "" ? true : Math.abs(listing.year - query.year) <= 1;
    const variantMatch = matchesVariantText(`${listing.model} ${listing.variant}`, query.variant);

    return yearMatch && variantMatch;
  });
  const listings = exactListings.length ? exactListings : modelListings;

  if (!listings.length) {
    const result = {
      listings: [],
      meta: {
        candidateCount: uniqueSummaries.length,
        detailCount: 0,
        fetchedAt: new Date(now).toISOString(),
        pageCount: pageResults.length,
        partialNote: "SGCarMart returned search results, but no listing details for this make and model survived parsing during this refresh.",
        totalMatches,
      },
      source: createLiveSource(
        query,
        [],
        pageResults.length,
        uniqueSummaries.length,
        totalMatches,
        undefined,
        "SGCarMart returned search results, but no listing details for this make and model survived parsing during this refresh.",
        options,
      ),
    } satisfies LiveScrapeResult;

    if (useCache) {
      cache.set(cacheKey, {
        createdAt: now,
        value: result,
      });
    }

    return result;
  }

  const fallbackNote =
    exactListings.length || (query.variant === "" && query.year === "")
      ? null
      : "No exact live year or variant match survived detail parsing, so the closest live listings from the same model search were used.";
  const combinedNote = [partialNotes[0], fallbackNote].filter(Boolean).join(" ").trim() || null;

  const result = {
    listings,
    meta: {
      candidateCount: uniqueSummaries.length,
      detailCount: listings.length,
      fetchedAt: new Date(now).toISOString(),
      pageCount: pageResults.length,
      partialNote: combinedNote,
      totalMatches,
    },
    source: createLiveSource(
      query,
      listings,
      pageResults.length,
      uniqueSummaries.length,
      totalMatches,
      undefined,
      combinedNote ?? undefined,
      options,
    ),
  } satisfies LiveScrapeResult;

  if (useCache) {
    cache.set(cacheKey, {
      createdAt: now,
      value: result,
    });
  }

  return result;
}
