import {
  getDashboardBootstrap as getMockDashboardBootstrap,
  getPricingSnapshot,
} from "@/lib/pricing-engine";
import { fetchLiveListingsFromApify, isApifyLivePricingConfigured } from "@/lib/apify-sgcarmart";
import { resolvePricingQueryInput } from "@/lib/pricing-input";
import { fetchLiveListingsFromSgCarMart, isSgCarMartLivePricingConfigured } from "@/lib/sgcarmart-scraper";
import type { DashboardBootstrap, PricingQuery, PricingSnapshot } from "@/lib/types";

type LiveProvider = "apify" | "direct" | "mock";
type SnapshotCacheEntry = {
  createdAt: number;
  snapshot: PricingSnapshot;
};

const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;

declare global {
  var __pricingSnapshotCache: Map<string, SnapshotCacheEntry> | undefined;
  var __pricingSnapshotInflight: Map<string, Promise<PricingSnapshot>> | undefined;
}

const LIVE_REFRESH_FALLBACK_NOTE =
  "Showing the last saved market snapshot because the live refresh failed just now. Try again in a minute.";

function isHostedRuntime() {
  return process.env.VERCEL === "1" || process.env.VERCEL_ENV != null;
}

function isHostedDirectScraperAllowed() {
  return process.env.SGCARMART_ALLOW_VERCEL_DIRECT === "true";
}

function getPreferredLiveProvider(): LiveProvider {
  const preferred = process.env.LIVE_SCRAPER_PROVIDER?.trim().toLowerCase();

  if (preferred === "mock") {
    return "mock";
  }

  if (preferred === "apify" && isApifyLivePricingConfigured()) {
    return "apify";
  }

  if (preferred === "direct" && isDirectLivePricingConfigured()) {
    return "direct";
  }

  if (isApifyLivePricingConfigured()) {
    return "apify";
  }

  if (isDirectLivePricingConfigured()) {
    return "direct";
  }

  return "mock";
}

function isDirectLivePricingConfigured() {
  if (!isSgCarMartLivePricingConfigured()) {
    return false;
  }

  return !isHostedRuntime() || isHostedDirectScraperAllowed();
}

export function isLivePricingConfigured() {
  return getPreferredLiveProvider() !== "mock";
}

function getSnapshotCache() {
  globalThis.__pricingSnapshotCache ??= new Map<string, SnapshotCacheEntry>();
  return globalThis.__pricingSnapshotCache;
}

function getInflightCache() {
  globalThis.__pricingSnapshotInflight ??= new Map<string, Promise<PricingSnapshot>>();
  return globalThis.__pricingSnapshotInflight;
}

function getSnapshotCacheEntry(key: string) {
  return getSnapshotCache().get(key) ?? null;
}

function getCacheTtlMs() {
  const parsed = Number(process.env.LIVE_PRICING_CACHE_TTL_MS ?? DEFAULT_CACHE_TTL_MS);
  return Number.isFinite(parsed) ? Math.max(30_000, parsed) : DEFAULT_CACHE_TTL_MS;
}

function buildCacheKey(query: PricingQuery, provider: LiveProvider) {
  return JSON.stringify({
    includeNearExpiry: query.includeNearExpiry,
    make: query.make.trim().toLowerCase(),
    maxMileageKm: query.maxMileageKm,
    maxOwners: query.maxOwners,
    model: query.model.trim().toLowerCase(),
    provider,
    sellerType: query.sellerType,
    variant: query.variant.trim().toLowerCase(),
    year: query.year,
  });
}

function getCachedSnapshot(key: string) {
  const entry = getSnapshotCacheEntry(key);
  if (!entry) {
    return null;
  }

  if (Date.now() - entry.createdAt > getCacheTtlMs()) {
    return null;
  }

  return entry.snapshot;
}

function setCachedSnapshot(key: string, snapshot: PricingSnapshot) {
  getSnapshotCache().set(key, {
    createdAt: Date.now(),
    snapshot,
  });
}

function getStaleSnapshot(key: string) {
  return getSnapshotCacheEntry(key)?.snapshot ?? null;
}

function withLiveFailureFallback(snapshot: PricingSnapshot) {
  return {
    ...snapshot,
    source: {
      ...snapshot.source,
      warning: LIVE_REFRESH_FALLBACK_NOTE,
    },
    notes: [...new Set([...snapshot.notes, LIVE_REFRESH_FALLBACK_NOTE])],
  } satisfies PricingSnapshot;
}

export function getDashboardBootstrap(): DashboardBootstrap {
  return {
    ...getMockDashboardBootstrap(),
    livePricingConfigured: isLivePricingConfigured(),
  };
}

export async function getLiveAwarePricingSnapshot(input: Partial<PricingQuery>) {
  const { correctionNotes, query } = resolvePricingQueryInput(input);
  const provider = getPreferredLiveProvider();
  const cacheKey = buildCacheKey(query, provider);
  const cached = getCachedSnapshot(cacheKey);
  const staleSnapshot = getStaleSnapshot(cacheKey);

  if (cached) {
    return cached;
  }

  const inflight = getInflightCache().get(cacheKey);
  if (inflight) {
    return inflight;
  }

  if (provider === "mock") {
    return getPricingSnapshot(query, {
      additionalNotes: isHostedRuntime()
        ? [
            ...correctionNotes,
            "Live SGCarMart scraping on Vercel requires an external worker. Configure the custom Apify task or actor to enable it.",
          ]
        : correctionNotes,
    });
  }

  const loader = (async () => {
    try {
      if (provider === "apify") {
        try {
          const { listings, source } = await fetchLiveListingsFromApify(query);
          const snapshot = getPricingSnapshot(query, {
            universeListings: listings,
            source,
            useMockFallback: false,
            additionalNotes: [
              ...correctionNotes,
              `Custom Apify worker hydrated ${listings.length} listing detail pages before dashboard filtering.`,
            ],
          });

          setCachedSnapshot(cacheKey, snapshot);
          return snapshot;
        } catch (error) {
          if (!isDirectLivePricingConfigured()) {
            throw error;
          }
        }
      }

      const { listings, source } = await fetchLiveListingsFromSgCarMart(query);
      const snapshot = getPricingSnapshot(query, {
        universeListings: listings,
        source,
        useMockFallback: false,
        additionalNotes: [...correctionNotes, `Live scraper hydrated ${listings.length} listing detail pages before dashboard filtering.`],
      });

      setCachedSnapshot(cacheKey, snapshot);
      return snapshot;
    } catch (error) {
      if (staleSnapshot) {
        return withLiveFailureFallback(staleSnapshot);
      }

      console.error("Live pricing refresh failed", {
        provider,
        query,
        error: error instanceof Error ? error.message : String(error),
      });

      throw new Error("Live market refresh is temporarily unavailable. Please try again in a minute.");
    }
  })();

  getInflightCache().set(cacheKey, loader);

  try {
    return await loader;
  } finally {
    getInflightCache().delete(cacheKey);
  }
}
