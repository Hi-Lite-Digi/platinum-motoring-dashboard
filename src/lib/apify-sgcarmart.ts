import type { Listing, PricingQuery, PricingSource } from "./types";
import type { LiveScrapeResult, SgCarMartScrapeMeta } from "./sgcarmart-scraper";

type ApifyDatasetItem = {
  listings?: Listing[];
  meta?: Partial<SgCarMartScrapeMeta> | null;
  query?: Partial<PricingQuery> | null;
};

const APIFY_BASE_URL = process.env.APIFY_BASE_URL?.trim() || "https://api.apify.com/v2";
const DEFAULT_TIMEOUT_SECS = 180;
const DEFAULT_MEMORY_MB = 2048;
const DEFAULT_MAX_PAGES = 5;
const DEFAULT_MAX_DETAILS = 200;
const RETRY_DELAY_MS = 1_500;

type RunProfile = {
  maxDetails: number;
  maxPages: number;
};

const RUN_PROFILES: RunProfile[] = [
  {
    maxDetails: DEFAULT_MAX_DETAILS,
    maxPages: DEFAULT_MAX_PAGES,
  },
  {
    maxDetails: 100,
    maxPages: 3,
  },
  {
    maxDetails: 40,
    maxPages: 1,
  },
];

function getApifyToken() {
  return process.env.APIFY_TOKEN?.trim() || "";
}

function getApifyTaskId() {
  return process.env.APIFY_TASK_ID?.trim() || "";
}

function getApifyActorId() {
  return process.env.APIFY_ACTOR_ID?.trim() || "";
}

function getApifyTimeoutSecs() {
  const parsed = Number(process.env.APIFY_TIMEOUT_SECS ?? DEFAULT_TIMEOUT_SECS);
  return Number.isFinite(parsed) ? parsed : DEFAULT_TIMEOUT_SECS;
}

function getApifyMemoryMb() {
  const parsed = Number(process.env.APIFY_MEMORY_MB ?? DEFAULT_MEMORY_MB);
  return Number.isFinite(parsed) ? parsed : DEFAULT_MEMORY_MB;
}

function buildSource(
  mode: "task" | "actor",
  query: PricingQuery,
  listings: Listing[],
  meta: SgCarMartScrapeMeta,
): PricingSource {
  const searchLabel = [query.make, query.model, query.variant].filter(Boolean).join(" ");

  return {
    id: mode === "task" ? "apify_task" : "apify_actor",
    label: mode === "task" ? "Custom SGCarMart task via Apify" : "Custom SGCarMart actor via Apify",
    isLive: true,
    rawListingCount: meta.candidateCount,
    detail: `Live SGCarMart scrape for ${searchLabel} via custom Apify ${mode} across ${meta.pageCount} result page${
      meta.pageCount === 1 ? "" : "s"
    } and ${listings.length} hydrated listing detail${listings.length === 1 ? "" : "s"}.${
      meta.totalMatches ? ` SGCarMart reported about ${meta.totalMatches.toLocaleString("en-SG")} total matches for this search.` : ""
    }${meta.partialNote ? ` ${meta.partialNote}` : ""}`,
    warning: "This path runs a live external scrape, so the first cold refresh can take up to a minute.",
  };
}

function getApifyMode() {
  if (getApifyTaskId()) {
    return "task" as const;
  }

  if (getApifyActorId()) {
    return "actor" as const;
  }

  return null;
}

function buildRunSyncEndpoint(mode: "task" | "actor") {
  const timeout = getApifyTimeoutSecs();
  const memory = getApifyMemoryMb();
  const searchParams = new URLSearchParams({
    memory: String(memory),
    timeout: String(timeout),
  });

  const path =
    mode === "task"
      ? `/actor-tasks/${encodeURIComponent(getApifyTaskId())}/run-sync`
      : `/acts/${encodeURIComponent(getApifyActorId())}/run-sync`;

  return `${APIFY_BASE_URL}${path}?${searchParams.toString()}`;
}

function shouldRetry(error: unknown, attempt: number) {
  if (attempt >= RUN_PROFILES.length) {
    return false;
  }

  const message = error instanceof Error ? error.message : "";
  return !message.includes(" 408") && !message.toLowerCase().includes("timed out");
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSync(mode: "task" | "actor", query: PricingQuery, profile: RunProfile) {
  const response = await fetch(buildRunSyncEndpoint(mode), {
    method: "POST",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${getApifyToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      ...query,
      maxDetails: profile.maxDetails,
      maxPages: profile.maxPages,
      proxyCountryCode: "SG",
    }),
    signal: AbortSignal.timeout((getApifyTimeoutSecs() + 10) * 1000),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Apify ${mode} sync run failed with ${response.status}.${body ? ` ${body.slice(0, 240)}` : ""}`);
  }

  return (await response.json()) as ApifyDatasetItem;
}

function normalizeMeta(listings: Listing[], meta?: Partial<SgCarMartScrapeMeta> | null): SgCarMartScrapeMeta {
  return {
    candidateCount: typeof meta?.candidateCount === "number" ? meta.candidateCount : listings.length,
    detailCount: typeof meta?.detailCount === "number" ? meta.detailCount : listings.length,
    fetchedAt: typeof meta?.fetchedAt === "string" ? meta.fetchedAt : new Date().toISOString(),
    pageCount: typeof meta?.pageCount === "number" ? meta.pageCount : 1,
    partialNote: typeof meta?.partialNote === "string" ? meta.partialNote : null,
    totalMatches: typeof meta?.totalMatches === "number" ? meta.totalMatches : null,
  };
}

function appendPartialNote(meta: SgCarMartScrapeMeta, note: string) {
  return {
    ...meta,
    partialNote: [meta.partialNote, note].filter(Boolean).join(" ").trim() || null,
  } satisfies SgCarMartScrapeMeta;
}

export function isApifyLivePricingConfigured() {
  return Boolean(getApifyToken() && getApifyMode());
}

export async function fetchLiveListingsFromApify(query: PricingQuery): Promise<LiveScrapeResult> {
  const mode = getApifyMode();
  if (!mode || !getApifyToken()) {
    throw new Error("Apify live pricing is not configured.");
  }

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= RUN_PROFILES.length; attempt += 1) {
    const profile = RUN_PROFILES[attempt - 1] ?? RUN_PROFILES[RUN_PROFILES.length - 1]!;

    try {
      const output = await runSync(mode, query, profile);
      let listings = Array.isArray(output.listings) ? output.listings : [];
      let meta = normalizeMeta(listings, output.meta);

      if (!listings.length && query.variant.trim()) {
        const broadenedOutput = await runSync(mode, { ...query, variant: "" }, profile);
        const broadenedListings = Array.isArray(broadenedOutput.listings) ? broadenedOutput.listings : [];

        if (broadenedListings.length) {
          listings = broadenedListings;
          meta = appendPartialNote(
            normalizeMeta(listings, broadenedOutput.meta),
            "The exact trim search returned no live SGCarMart results, so the dashboard widened the scrape to the same make and model.",
          );
        }
      }

      return {
        listings,
        meta,
        source: buildSource(mode, query, listings, meta),
      };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("Apify live pricing request failed.");

      if (!shouldRetry(lastError, attempt)) {
        throw lastError;
      }

      await sleep(RETRY_DELAY_MS);
    }
  }

  throw lastError ?? new Error("Apify live pricing request failed.");
}
