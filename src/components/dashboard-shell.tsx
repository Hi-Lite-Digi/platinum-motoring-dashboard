"use client";

import { startTransition, useCallback, useEffect, useRef, useState } from "react";

import { extractVehicleDocumentFromImage } from "@/lib/vehicle-document-ocr";
import type { ParsedVehicleDocument } from "@/lib/vehicle-document-parser";
import { VEHICLE_CATALOG } from "@/lib/vehicle-catalog";
import type {
  ComparableListing,
  DashboardBootstrap,
  PricingQuery,
  PricingSnapshot,
  WatchlistSeed,
} from "@/lib/types";

const currencyFormatter = new Intl.NumberFormat("en-SG", {
  style: "currency",
  currency: "SGD",
  maximumFractionDigits: 0,
});

const depreciationFormatter = new Intl.NumberFormat("en-SG", {
  style: "currency",
  currency: "SGD",
  maximumFractionDigits: 0,
});

const numberFormatter = new Intl.NumberFormat("en-SG", {
  maximumFractionDigits: 1,
});

const timeFormatter = new Intl.DateTimeFormat("en-SG", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Singapore",
});

const WATCHLIST_STORAGE_KEY = "platinum-motoring-watchlist";
const MAKE_LIST_ID = "vehicle-make-options";
const MODEL_LIST_ID = "vehicle-model-options";
const DOCUMENT_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/jpg";
const LOADING_STEPS = [
  { afterMs: 0, label: "Searching current listings" },
  { afterMs: 6_000, label: "Checking matching trims" },
  { afterMs: 14_000, label: "Comparing asking prices and depreciation" },
  { afterMs: 24_000, label: "Preparing your price range" },
];

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function dedupeStrings(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function mergeDocumentIntoQuery(current: PricingQuery, document: ParsedVehicleDocument): PricingQuery {
  return {
    ...current,
    make: document.make || current.make,
    model: document.model || current.model,
    variant: document.variant || "",
    year: document.year === "" ? current.year : document.year,
  };
}

function matchesWatchlistPreset(item: WatchlistSeed, preset: DashboardBootstrap["presets"][number]) {
  const sameLabel = normalize(item.label) === normalize(preset.label);
  const sameMake = normalize(item.make) === normalize(preset.query.make);
  const sameModel = normalize(item.model) === normalize(preset.query.model);

  return sameLabel || (sameMake && sameModel);
}

function resolveWatchlistQuery(
  item: WatchlistSeed,
  presets: DashboardBootstrap["presets"],
  fallbackQuery: PricingQuery,
): PricingQuery | null {
  if (item.savedQuery) {
    return { ...item.savedQuery };
  }

  const preset = presets.find((entry) => matchesWatchlistPreset(item, entry));
  if (preset) {
    return { ...preset.query };
  }

  if (!item.make.trim() || !item.model.trim()) {
    return null;
  }

  return {
    ...fallbackQuery,
    make: item.make,
    model: item.model,
    variant: "",
    year: "",
    sellerType: "all",
  };
}

function hydrateWatchlistEntries(
  entries: WatchlistSeed[],
  presets: DashboardBootstrap["presets"],
  fallbackQuery: PricingQuery,
) {
  return entries.map((entry) => {
    const savedQuery = resolveWatchlistQuery(entry, presets, fallbackQuery);
    return savedQuery && !entry.savedQuery ? { ...entry, savedQuery } : entry;
  });
}

function formatCurrency(value: number) {
  return currencyFormatter.format(value);
}

function formatDepreciation(value: number) {
  return `${depreciationFormatter.format(value)}/yr`;
}

function formatDirectionalDepreciation(value: number, isDirectional: boolean) {
  return `${isDirectional ? "~" : ""}${formatDepreciation(value)}`;
}

function formatPercent(value: number) {
  return `${value >= 0 ? "+" : ""}${numberFormatter.format(value)}%`;
}

function formatTime(value: string) {
  return timeFormatter.format(new Date(value));
}

function confidenceClass(confidence: PricingSnapshot["recommendation"]["confidence"]) {
  switch (confidence) {
    case "High":
      return "bg-[#def7e9] text-[#166247]";
    case "Medium":
      return "bg-[#fff2d6] text-[#8a5200]";
    case "Low":
      return "bg-[#ffe4dc] text-[#9f3b1d]";
    default:
      return "bg-[#e7ebef] text-[#44525c]";
  }
}

function velocityClass(velocity: PricingSnapshot["signals"]["velocity"]) {
  switch (velocity) {
    case "Fast":
      return "bg-[#d7f6ef] text-[#146a58]";
    case "Balanced":
      return "bg-[#f3e6c8] text-[#815718]";
    default:
      return "bg-[#ebedf0] text-[#44525c]";
  }
}

function sellerLabel(value: PricingQuery["sellerType"]) {
  switch (value) {
    case "dealer":
      return "Dealer only";
    case "private":
      return "Private only";
    default:
      return "All sellers";
  }
}

function documentTypeLabel(value: ParsedVehicleDocument["docType"]) {
  switch (value) {
    case "lta_registration":
      return "LTA registration page";
    case "onemotoring_rebate":
      return "OneMotoring rebate page";
    case "onemotoring_vehicle":
      return "OneMotoring vehicle page";
    default:
      return "Vehicle document";
  }
}

function Sparkline({ data, tone }: { data: number[]; tone: "teal" | "rust" }) {
  if (!data.length) {
    return <div className="h-14 rounded-2xl bg-black/[0.04]" />;
  }

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const stroke = tone === "teal" ? "#0f7667" : "#b45309";
  const fill = tone === "teal" ? "rgba(15, 118, 103, 0.12)" : "rgba(180, 83, 9, 0.12)";
  const points = data
    .map((value, index) => {
      const x = data.length === 1 ? 50 : (index / (data.length - 1)) * 100;
      const y = 36 - ((value - min) / range) * 28;
      return `${x},${y}`;
    })
    .join(" ");

  const area = `0,36 ${points} 100,36`;

  return (
    <svg viewBox="0 0 100 40" className="h-14 w-full">
      <polyline fill={fill} points={area} />
      <polyline fill="none" stroke={stroke} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" points={points} />
    </svg>
  );
}

function ComparableTable({ listings }: { listings: ComparableListing[] }) {
  return (
    <div className="overflow-hidden rounded-[26px] border border-black/8">
      <div className="max-h-[34rem] overflow-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        <table className="min-w-full text-sm">
          <thead className="bg-[#111f23] text-left text-[11px] uppercase tracking-[0.24em] text-white/62">
            <tr>
              <th className="px-4 py-3 font-medium">Listing</th>
              <th className="px-4 py-3 font-medium">Seller</th>
              <th className="px-4 py-3 font-medium">Mileage</th>
              <th className="px-4 py-3 font-medium">Owners</th>
              <th className="px-4 py-3 font-medium">COE</th>
              <th className="px-4 py-3 font-medium">Ask</th>
              <th className="px-4 py-3 font-medium">Depn</th>
            </tr>
          </thead>
          <tbody className="bg-white/72">
            {listings.map((listing) => (
              <tr key={listing.id} className="border-t border-black/6 text-[#122026]">
                <td className="px-4 py-3">
                  <div className="font-medium">{listing.variant}</div>
                  <div className="text-xs text-[#51616c]">{listing.dealerName}</div>
                </td>
                <td className="px-4 py-3 capitalize text-[#51616c]">{listing.sellerType}</td>
                <td className="px-4 py-3 text-[#122026]">
                  {listing.mileageKm == null ? "-" : `${listing.mileageKm.toLocaleString("en-SG")} km`}
                </td>
                <td className="px-4 py-3 text-[#122026]">{listing.owners ?? "-"}</td>
                <td className="px-4 py-3 text-[#122026]">{listing.coeMonthsRemaining == null ? "-" : `${listing.coeMonthsRemaining} mo`}</td>
                <td className="px-4 py-3 font-medium">{formatCurrency(listing.askingPrice)}</td>
                <td className="px-4 py-3 text-[#0f7667]">{formatDepreciation(listing.annualDepreciation)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DashboardShell({
  initialSnapshot,
  presets,
  watchlistSeeds,
  overview,
}: DashboardBootstrap) {
  const [form, setForm] = useState<PricingQuery>(initialSnapshot.query);
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [watchlist, setWatchlist] = useState<WatchlistSeed[]>(() =>
    hydrateWatchlistEntries(watchlistSeeds, presets, initialSnapshot.query),
  );
  const [detectedDocument, setDetectedDocument] = useState<ParsedVehicleDocument | null>(null);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [documentProgress, setDocumentProgress] = useState<{ fileName: string; message: string; progress: number } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watchlistLoaded, setWatchlistLoaded] = useState(false);
  const [autoRefresh] = useState(false);
  const [loadingElapsedMs, setLoadingElapsedMs] = useState(0);
  const activeRequestIdRef = useRef(0);
  const activeControllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const exactMake = VEHICLE_CATALOG.find((entry) => normalize(entry.make) === normalize(form.make)) ?? null;
  const catalogModelOptions = exactMake?.models ?? [];
  const modelOptions = dedupeStrings([...catalogModelOptions.map((entry) => entry.model), form.model]);
  const exactModel = catalogModelOptions.find((entry) => normalize(entry.model) === normalize(form.model)) ?? null;
  const variantOptions = dedupeStrings([...(exactModel?.variants ?? []), form.variant]);
  const loadingStep =
    LOADING_STEPS.filter((step) => loadingElapsedMs >= step.afterMs).at(-1)?.label ?? LOADING_STEPS[0]!.label;
  const loadingProgress = Math.min(94, Math.max(10, Math.round((loadingElapsedMs / 30_000) * 100)));
  const isParsingDocument = documentProgress != null;
  const searchFeedback = snapshot.notes.find((note) => note.startsWith("Search adjusted to ")) ?? null;
  const isDirectionalPricing =
    snapshot.recommendation.confidence === "Low" ||
    snapshot.recommendation.confidence === "Insufficient data" ||
    snapshot.recommendation.cleanComparableCount < 3;
  const hasSevenDayTrend = snapshot.signals.sevenDaySeries.length >= 2;
  const hasThirtyDayTrend = snapshot.signals.thirtyDaySeries.length >= 2;
  const hasHistoricalDeals = snapshot.historical.units > 0;
  const hasSnapshotQuery = Boolean(snapshot.query.make.trim() && snapshot.query.model.trim() && snapshot.query.year !== "");
  const canSubmitManualQuery = Boolean(form.make.trim() && form.model.trim() && form.year !== "");

  const requestSnapshot = useCallback(async (requestId: number, controller: AbortController, nextQuery: PricingQuery) => {
    try {
      const response = await fetch("/api/pricing", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(nextQuery),
        signal: controller?.signal,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || "Failed to refresh pricing snapshot.");
      }

      const data = (await response.json()) as PricingSnapshot;
      if (requestId !== activeRequestIdRef.current) {
        return;
      }

      startTransition(() => {
        setSnapshot(data);
        setForm(data.query);
        setError(null);
        setIsLoading(false);
      });
    } catch (requestError) {
      if (requestError instanceof DOMException && requestError.name === "AbortError") {
        return;
      }

      if (requestId !== activeRequestIdRef.current) {
        return;
      }

      startTransition(() => {
        setError(requestError instanceof Error ? requestError.message : "Unable to refresh the dashboard.");
        setIsLoading(false);
      });
    }
  }, []);

  const queryMarket = useCallback(
    async (nextQuery: PricingQuery) => {
      activeControllerRef.current?.abort();

      const requestId = activeRequestIdRef.current + 1;
      const controller = new AbortController();

      activeRequestIdRef.current = requestId;
      activeControllerRef.current = controller;

      setIsLoading(true);
      setError(null);

      await requestSnapshot(requestId, controller, nextQuery);
    },
    [requestSnapshot],
  );

  useEffect(() => {
    const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as WatchlistSeed[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setWatchlist(hydrateWatchlistEntries(parsed, presets, initialSnapshot.query));
        }
      } catch {
        window.localStorage.removeItem(WATCHLIST_STORAGE_KEY);
      }
    }

    setWatchlistLoaded(true);
  }, [initialSnapshot.query, presets]);

  useEffect(() => {
    if (!watchlistLoaded) {
      return;
    }

    window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
  }, [watchlist, watchlistLoaded]);

  useEffect(() => {
    if (!autoRefresh) {
      return;
    }

    const timer = window.setInterval(() => {
      void queryMarket(form);
    }, 60000);

    return () => window.clearInterval(timer);
  }, [autoRefresh, form, queryMarket]);

  useEffect(() => {
    return () => {
      activeControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isLoading) {
      setLoadingElapsedMs(0);
      return;
    }

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setLoadingElapsedMs(Date.now() - startedAt);
    }, 250);

    return () => window.clearInterval(timer);
  }, [isLoading]);

  const setMake = (value: string) => {
    setForm((current) => ({
      ...current,
      make: value,
      model: "",
      variant: "",
    }));
  };

  const setModel = (value: string) => {
    setForm((current) => ({
      ...current,
      model: value,
      variant: "",
    }));
  };

  const refreshDetectedDocumentPricing = () => {
    if (!detectedDocument) {
      return;
    }

    const nextQuery = mergeDocumentIntoQuery(form, detectedDocument);
    setForm(nextQuery);
    void queryMarket(nextQuery);
  };

  const addCurrentToWatchlist = () => {
    if (!hasSnapshotQuery) {
      return;
    }

    const nextItem: WatchlistSeed = {
      id: `${snapshot.query.make}-${snapshot.query.model}-${snapshot.query.year}-${Date.now()}`,
      label: [snapshot.query.make, snapshot.query.model, snapshot.query.variant].filter(Boolean).join(" ").trim(),
      make: snapshot.query.make,
      model: snapshot.query.model,
      savedQuery: { ...snapshot.query },
      targetDepreciation: Math.round(snapshot.recommendation.medianDepreciation / 100) * 100,
      lastAlert: snapshot.asOf,
      velocity: snapshot.signals.velocity,
    };

    setWatchlist((current) => {
      const alreadyExists = current.some(
        (entry) =>
          normalize(entry.make) === normalize(nextItem.make) &&
          normalize(entry.model) === normalize(nextItem.model) &&
          normalize(entry.savedQuery?.variant ?? "") === normalize(nextItem.savedQuery?.variant ?? "") &&
          entry.savedQuery?.year === nextItem.savedQuery?.year,
      );
      return alreadyExists ? current : [nextItem, ...current];
    });
  };

  const loadWatchlistItem = (item: WatchlistSeed) => {
    const nextQuery = resolveWatchlistQuery(item, presets, initialSnapshot.query);
    if (!nextQuery) {
      setError("This saved model is missing key fields. Save it again after running a search.");
      return;
    }

    setDetectedDocument(null);
    setDocumentError(null);
    setForm(nextQuery);

    if (nextQuery.year === "") {
      setError("This saved model needs an original registration year before pricing can run.");
      return;
    }

    void queryMarket(nextQuery);
  };

  const applyPreset = (presetId: string) => {
    const preset = presets.find((entry) => entry.id === presetId);
    if (!preset) {
      return;
    }

    setForm(preset.query);
    void queryMarket(preset.query);
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmitManualQuery) {
      return;
    }
    void queryMarket(form);
  };

  const handleDocumentFile = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      setDocumentError("Upload a JPG, PNG, or WebP screenshot.");
      return;
    }

    setDetectedDocument(null);
    setDocumentError(null);
    setDocumentProgress({
      fileName: file.name,
      message: "Preparing document",
      progress: 4,
    });

    try {
      const parsed = await extractVehicleDocumentFromImage(file, (progress) => {
        setDocumentProgress({
          fileName: file.name,
          message: progress.message,
          progress: progress.progress,
        });
      });

      const nextQuery = mergeDocumentIntoQuery(form, parsed);
      setDetectedDocument(parsed);
      setForm(nextQuery);
      setDocumentProgress(null);
      void queryMarket(nextQuery);
    } catch (uploadError) {
      setDetectedDocument(null);
      setDocumentProgress(null);
      setDocumentError(uploadError instanceof Error ? uploadError.message : "Unable to read the uploaded image.");
    }
  };

  return (
    <main className="min-h-screen bg-transparent text-[#0f1d21]">
      <section className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-5 sm:px-6 lg:px-8 lg:py-8">
        <div className="order-2 grid gap-6 xl:grid-cols-[1.18fr_0.82fr]">
          <section className="rounded-[34px] border border-black/8 bg-[linear-gradient(145deg,rgba(10,32,37,0.96),rgba(22,64,74,0.92))] p-6 text-white shadow-[0_24px_70px_rgba(17,31,35,0.18)] sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.32em] text-white/60">Platinum Motoring</p>
                <h1 className="mt-3 max-w-3xl text-3xl font-semibold tracking-[-0.04em] sm:text-5xl">
                  Used car pricing dashboard.
                </h1>
              </div>
              <div className="rounded-full border border-white/14 bg-white/10 px-4 py-2 text-sm text-white/78">
                {hasSnapshotQuery ? (snapshot.source.isLive ? "Current market view" : "Pricing view") : "Ready to search"}
              </div>
            </div>

            <div className="mt-6 grid gap-4 sm:grid-cols-3">
              {hasSnapshotQuery ? (
                <>
                  <div className="rounded-[26px] border border-white/10 bg-white/8 p-4">
                    <div className="text-xs uppercase tracking-[0.28em] text-white/52">
                      {isDirectionalPricing ? "Directional benchmark" : "Market benchmark"}
                    </div>
                    <div className="mt-3 text-3xl font-semibold">
                      {formatDirectionalDepreciation(snapshot.recommendation.medianDepreciation, isDirectionalPricing)}
                    </div>
                    <div className="mt-2 text-sm text-white/68">{snapshot.matchedDataset}</div>
                  </div>
                  <div className="rounded-[26px] border border-white/10 bg-white/8 p-4">
                    <div className="text-xs uppercase tracking-[0.28em] text-white/52">Suggested range</div>
                    <div className="mt-3 text-3xl font-semibold">
                      {formatCurrency(snapshot.recommendation.low)} to {formatCurrency(snapshot.recommendation.high)}
                    </div>
                    <div className="mt-2 text-sm text-white/68">
                      {isDirectionalPricing
                        ? `${snapshot.recommendation.cleanComparableCount} matched listings used. Treat this as a guide, not a hard number.`
                        : `${snapshot.recommendation.cleanComparableCount} matched listings used.`}
                    </div>
                  </div>
                  <div className="rounded-[26px] border border-white/10 bg-white/8 p-4">
                    <div className="text-xs uppercase tracking-[0.28em] text-white/52">Listings reviewed</div>
                    <div className="mt-3 text-3xl font-semibold">{snapshot.source.rawListingCount}</div>
                    <div className="mt-2 text-sm text-white/68">Updated {formatTime(snapshot.asOf)}</div>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded-[26px] border border-white/10 bg-white/8 p-4">
                    <div className="text-xs uppercase tracking-[0.28em] text-white/52">1. Enter the car</div>
                    <div className="mt-3 text-2xl font-semibold">Make, model, and original reg. year</div>
                    <div className="mt-2 text-sm text-white/68">Or upload a OneMotoring or LTA screenshot above.</div>
                  </div>
                  <div className="rounded-[26px] border border-white/10 bg-white/8 p-4">
                    <div className="text-xs uppercase tracking-[0.28em] text-white/52">2. Search the market</div>
                    <div className="mt-3 text-2xl font-semibold">Live SGCarMart benchmark</div>
                    <div className="mt-2 text-sm text-white/68">The dashboard stays idle until you provide a car.</div>
                  </div>
                  <div className="rounded-[26px] border border-white/10 bg-white/8 p-4">
                    <div className="text-xs uppercase tracking-[0.28em] text-white/52">3. Review results</div>
                    <div className="mt-3 text-2xl font-semibold">Buy range and comparables</div>
                    <div className="mt-2 text-sm text-white/68">Best matches, trims, and market signals appear after the first search.</div>
                  </div>
                </>
              )}
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className="rounded-full border border-white/16 bg-white/10 px-4 py-2 text-sm text-white transition hover:bg-white/18"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="mt-6 max-w-3xl text-sm leading-7 text-white/76">
              Use the presets or enter a model to compare similar listings and set a buy range.
            </div>
          </section>

          <section className="rounded-[34px] border border-black/8 bg-white/72 p-6 shadow-[0_24px_70px_rgba(17,31,35,0.08)] backdrop-blur">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-[0.28em] text-[#6a7880]">Overview</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">At a glance</h2>
              </div>
              <div className="rounded-full bg-[#eff3f5] px-3 py-2 text-sm text-[#40515a]">Manual refresh</div>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-[24px] bg-[#f4efe7] p-4">
                <div className="text-xs uppercase tracking-[0.24em] text-[#7d6842]">Past deals</div>
                <div className="mt-2 text-3xl font-semibold">{overview.historicalDeals}</div>
                <div className="mt-2 text-sm text-[#615646]">Deals in the current history set.</div>
              </div>
              <div className="rounded-[24px] bg-[#e9f4f2] p-4">
                <div className="text-xs uppercase tracking-[0.24em] text-[#286355]">Average margin</div>
                <div className="mt-2 text-3xl font-semibold">{formatCurrency(overview.averageMargin)}</div>
                <div className="mt-2 text-sm text-[#365c54]">Average profit across past deals.</div>
              </div>
              <div className="rounded-[24px] bg-[#f1eef7] p-4">
                <div className="text-xs uppercase tracking-[0.24em] text-[#665c7f]">Models tracked</div>
                <div className="mt-2 text-3xl font-semibold">{overview.modelsTracked}</div>
                <div className="mt-2 text-sm text-[#534a66]">Models currently saved in the dashboard.</div>
              </div>
              <div className="rounded-[24px] bg-[#f9ebe6] p-4">
                <div className="text-xs uppercase tracking-[0.24em] text-[#8a523d]">Saved models</div>
                <div className="mt-2 text-3xl font-semibold">{watchlist.length}</div>
                <div className="mt-2 text-sm text-[#6a5146]">Models you want to keep an eye on.</div>
              </div>
            </div>

            <div className="mt-5 rounded-[26px] border border-black/8 bg-[#111f23] p-5 text-white">
              <div className="text-xs uppercase tracking-[0.28em] text-white/54">Filters used</div>
              <div className="mt-3 flex flex-wrap gap-2 text-sm text-white/82">
                <span className="rounded-full bg-white/10 px-3 py-1">Star + Spotlight ads removed</span>
                <span className="rounded-full bg-white/10 px-3 py-1">COE limit</span>
                <span className="rounded-full bg-white/10 px-3 py-1">Price outliers removed</span>
                <span className="rounded-full bg-white/10 px-3 py-1">Trim match</span>
                <span className="rounded-full bg-white/10 px-3 py-1">Seller match</span>
              </div>
            </div>
          </section>
        </div>

        <div className="order-1 grid gap-6">
          <section className="rounded-[34px] border border-black/8 bg-white/72 p-6 shadow-[0_24px_70px_rgba(17,31,35,0.08)] backdrop-blur">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.28em] text-[#6a7880]">Search</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">Find similar cars</h2>
              </div>
              <div className="rounded-full bg-[#ecf6f4] px-3 py-2 text-sm text-[#1d6b5b]">
                {sellerLabel(form.sellerType)}
              </div>
            </div>

            <form className="mt-5 space-y-4" onSubmit={submit}>
              <input
                ref={fileInputRef}
                accept={DOCUMENT_IMAGE_ACCEPT}
                className="hidden"
                type="file"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) {
                    void handleDocumentFile(file);
                  }

                  event.currentTarget.value = "";
                }}
              />

              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const file = event.dataTransfer.files?.[0];
                  if (file) {
                    void handleDocumentFile(file);
                  }
                }}
                className="rounded-[26px] border border-dashed border-[#0f7667]/28 bg-[#eef7f5] px-4 py-5 transition hover:border-[#0f7667]/48 hover:bg-[#e8f3f1]"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-[#17353d]">Drop a OneMotoring or LTA screenshot here</div>
                    <div className="mt-1 text-sm text-[#5a6b74]">We use the original registration date from the document to search the market.</div>
                  </div>
                  <div className="rounded-full bg-white px-4 py-2 text-sm font-medium text-[#0f7667]">Choose image</div>
                </div>
              </div>

              {isParsingDocument ? (
                <div className="rounded-[24px] border border-black/8 bg-[#f8f7f3] px-4 py-4">
                  <div className="flex items-center justify-between gap-3 text-sm text-[#31434b]">
                    <span>{documentProgress.message}</span>
                    <span>{documentProgress.fileName}</span>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-black/8">
                    <div
                      className="h-full rounded-full bg-[#0f7667] transition-[width] duration-300 ease-out"
                      style={{ width: `${documentProgress.progress}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {documentError ? (
                <div className="rounded-2xl border border-[#eeb8a7] bg-[#fff1ec] px-4 py-3 text-sm text-[#9f3b1d]">{documentError}</div>
              ) : null}

              {detectedDocument ? (
                <div className="rounded-[26px] border border-black/8 bg-[#faf8f2] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-[#122026]">{detectedDocument.summary}</div>
                      <div className="mt-1 text-sm text-[#55656f]">{documentTypeLabel(detectedDocument.docType)}</div>
                    </div>
                    <div className={`rounded-full px-3 py-2 text-sm font-medium ${confidenceClass(detectedDocument.confidence)}`}>
                      {detectedDocument.confidence}
                    </div>
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-[20px] bg-white px-4 py-3">
                      <div className="text-xs uppercase tracking-[0.2em] text-[#6a7880]">Detected car</div>
                      <div className="mt-2 text-sm font-medium text-[#122026]">
                        {[detectedDocument.make, detectedDocument.model, detectedDocument.variant].filter(Boolean).join(" ")}
                      </div>
                    </div>
                    <div className="rounded-[20px] bg-white px-4 py-3">
                      <div className="text-xs uppercase tracking-[0.2em] text-[#6a7880]">Original reg. year</div>
                      <div className="mt-2 text-sm font-medium text-[#122026]">{detectedDocument.year || "-"}</div>
                    </div>
                    <div className="rounded-[20px] bg-white px-4 py-3">
                      <div className="text-xs uppercase tracking-[0.2em] text-[#6a7880]">Vehicle no.</div>
                      <div className="mt-2 text-sm font-medium text-[#122026]">{detectedDocument.vehicleNumber ?? "-"}</div>
                    </div>
                    <div className="rounded-[20px] bg-white px-4 py-3">
                      <div className="text-xs uppercase tracking-[0.2em] text-[#6a7880]">Original reg. date</div>
                      <div className="mt-2 text-sm font-medium text-[#122026]">
                        {detectedDocument.originalRegistrationDate ?? detectedDocument.registrationDate ?? "Screenshot image"}
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={refreshDetectedDocumentPricing}
                      disabled={isLoading}
                      className="rounded-full bg-[#111f23] px-5 py-3 text-sm font-medium text-white transition hover:bg-[#183238] disabled:cursor-wait disabled:opacity-70"
                    >
                      {isLoading ? "Checking market..." : "Refresh pricing for detected car"}
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-full border border-black/10 bg-white px-5 py-3 text-sm font-medium text-[#122026] transition hover:bg-[#f5f7f8]"
                    >
                      Try another image
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-[#31434b]">Make</span>
                  <input
                    list={MAKE_LIST_ID}
                    value={form.make}
                    onChange={(event) => setMake(event.target.value)}
                    placeholder="Start typing a make"
                    className="w-full rounded-2xl border border-black/10 bg-white px-4 py-3 outline-none transition focus:border-[#0f7667]"
                  />
                  <datalist id={MAKE_LIST_ID}>
                    {VEHICLE_CATALOG.map((entry) => (
                      <option key={entry.make} value={entry.make} />
                    ))}
                  </datalist>
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-[#31434b]">Model</span>
                  <input
                    list={MODEL_LIST_ID}
                    value={form.model}
                    onChange={(event) => setModel(event.target.value)}
                    disabled={!form.make.trim()}
                    placeholder={form.make.trim() ? "Start typing a model" : "Choose a make first"}
                    className="w-full rounded-2xl border border-black/10 bg-white px-4 py-3 outline-none transition focus:border-[#0f7667]"
                  />
                  <datalist id={MODEL_LIST_ID}>
                    {modelOptions.map((entry) => (
                      <option key={entry} value={entry} />
                    ))}
                  </datalist>
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-[#31434b]">Original registration year</span>
                  <input
                    value={form.year}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        year: event.target.value === "" ? "" : Number(event.target.value),
                      }))
                    }
                    type="number"
                    placeholder="e.g. 2021"
                    className="w-full rounded-2xl border border-black/10 bg-white px-4 py-3 outline-none transition focus:border-[#0f7667]"
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-[#31434b]">Variant</span>
                  <select
                    value={form.variant}
                    onChange={(event) => setForm((current) => ({ ...current, variant: event.target.value }))}
                    disabled={!form.model.trim()}
                    className="w-full rounded-2xl border border-black/10 bg-white px-4 py-3 outline-none transition focus:border-[#0f7667]"
                  >
                    <option value="">{form.model.trim() ? "Any variant" : "Choose a model first"}</option>
                    {variantOptions.map((variant) => (
                      <option key={variant} value={variant}>
                        {variant}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-[#31434b]">Seller type</span>
                  <select
                    value={form.sellerType}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        sellerType: event.target.value as PricingQuery["sellerType"],
                      }))
                    }
                    className="w-full rounded-2xl border border-black/10 bg-white px-4 py-3 outline-none transition focus:border-[#0f7667]"
                  >
                    <option value="all">All sellers</option>
                    <option value="dealer">Dealer only</option>
                    <option value="private">Private only</option>
                  </select>
                </label>
                <label className="flex items-center gap-3 rounded-[24px] border border-black/8 bg-[#f4efe7] px-4 py-4 text-sm text-[#514738]">
                  <input
                    type="checkbox"
                    checked={form.includeNearExpiry}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, includeNearExpiry: event.target.checked }))
                    }
                    className="h-4 w-4 accent-[#0f7667]"
                  />
                  Include cars with fewer than 12 months of COE left
                </label>
              </div>

              {error ? (
                <div className="rounded-2xl border border-[#eeb8a7] bg-[#fff1ec] px-4 py-3 text-sm text-[#9f3b1d]">{error}</div>
              ) : null}

              {!error && searchFeedback ? (
                <div className="rounded-2xl border border-[#c8e6df] bg-[#eef7f5] px-4 py-3 text-sm text-[#1d6b5b]">{searchFeedback}</div>
              ) : null}

              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  disabled={isLoading || !canSubmitManualQuery}
                  className="rounded-full bg-[#111f23] px-5 py-3 text-sm font-medium text-white transition hover:bg-[#183238] disabled:cursor-wait disabled:opacity-70"
                >
                  {isLoading ? "Refreshing..." : "Refresh pricing"}
                </button>
                <button
                  type="button"
                  onClick={addCurrentToWatchlist}
                  disabled={!hasSnapshotQuery}
                  className="rounded-full border border-black/10 bg-white px-5 py-3 text-sm font-medium text-[#122026] transition hover:bg-[#f5f7f8] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Add current model to watchlist
                </button>
              </div>

              {isLoading ? (
                <div className="rounded-[24px] border border-black/8 bg-[#f8f7f3] px-4 py-4">
                  <div className="flex items-center justify-between gap-3 text-sm text-[#31434b]">
                    <span>{loadingStep}</span>
                    <span>{Math.max(1, Math.floor(loadingElapsedMs / 1000))}s elapsed</span>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-black/8">
                    <div
                      className="h-full rounded-full bg-[#0f7667] transition-[width] duration-300 ease-out"
                      style={{ width: `${loadingProgress}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </form>
          </section>

          <section className="rounded-[34px] border border-black/8 bg-[linear-gradient(180deg,rgba(244,239,231,0.96),rgba(255,255,255,0.86))] p-6 shadow-[0_24px_70px_rgba(17,31,35,0.08)]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.28em] text-[#786c5d]">Buy range</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">{hasSnapshotQuery ? snapshot.matchedDataset : "No search yet"}</h2>
              </div>
              {hasSnapshotQuery ? (
                <div className={`rounded-full px-3 py-2 text-sm font-medium ${confidenceClass(snapshot.recommendation.confidence)}`}>
                  {snapshot.recommendation.confidence}
                </div>
              ) : null}
            </div>

            {hasSnapshotQuery ? (
              <div className="mt-5 grid gap-4 md:grid-cols-[1.15fr_0.85fr]">
                <div className="rounded-[28px] bg-[#111f23] p-5 text-white">
                  <div className="text-xs uppercase tracking-[0.24em] text-white/54">Recommended range</div>
                  <div className="mt-3 text-4xl font-semibold tracking-[-0.05em]">
                    {formatCurrency(snapshot.recommendation.low)} to {formatCurrency(snapshot.recommendation.high)}
                  </div>
                  <div className="mt-4 text-sm leading-7 text-white/72">{snapshot.recommendation.summary}</div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {snapshot.recommendation.flags.map((flag) => (
                      <span key={flag} className="rounded-full bg-white/10 px-3 py-1 text-xs text-white/78">
                        {flag}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3">
                  <div className="rounded-[24px] bg-white p-4 shadow-sm">
                    <div className="text-xs uppercase tracking-[0.24em] text-[#6a7880]">Market ask</div>
                    <div className="mt-2 text-3xl font-semibold">{formatCurrency(snapshot.recommendation.medianAskingPrice)}</div>
                  </div>
                  <div className="rounded-[24px] bg-white p-4 shadow-sm">
                    <div className="text-xs uppercase tracking-[0.24em] text-[#6a7880]">Spread</div>
                    <div className="mt-2 text-3xl font-semibold">{numberFormatter.format(snapshot.recommendation.spreadPct)}%</div>
                  </div>
                  <div className="rounded-[24px] bg-white p-4 shadow-sm">
                    <div className="text-xs uppercase tracking-[0.24em] text-[#6a7880]">Last refresh</div>
                    <div className="mt-2 text-lg font-semibold">{formatTime(snapshot.asOf)}</div>
                  </div>
                  <div className="rounded-[24px] bg-white p-4 shadow-sm">
                    <div className="text-xs uppercase tracking-[0.24em] text-[#6a7880]">Listings reviewed</div>
                    <div className="mt-2 text-3xl font-semibold">{snapshot.source.rawListingCount}</div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-5 rounded-[28px] bg-[#111f23] p-5 text-white">
                <div className="text-xs uppercase tracking-[0.24em] text-white/54">Ready when you are</div>
                <div className="mt-3 text-3xl font-semibold tracking-[-0.04em]">Start with a car search.</div>
                <div className="mt-4 max-w-3xl text-sm leading-7 text-white/72">
                  Enter the make, model, and original registration year, or upload a vehicle document. The buy range,
                  market ask, spread, and listing counts will appear after that first search.
                </div>
              </div>
            )}

            {snapshot.recommendation.anomaly ? (
              <div className="mt-4 rounded-[24px] border border-[#e9c56f] bg-[#fff6de] px-4 py-4 text-sm text-[#7a5b0d]">
                {snapshot.recommendation.anomaly}
              </div>
            ) : null}

          </section>
        </div>

        <div className="order-3 grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
          <section className="rounded-[34px] border border-black/8 bg-white/72 p-6 shadow-[0_24px_70px_rgba(17,31,35,0.08)] backdrop-blur">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.28em] text-[#6a7880]">Matches</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">Best matches</h2>
              </div>
              <div className="rounded-full bg-[#ecf6f4] px-3 py-2 text-sm text-[#1d6b5b]">
                {snapshot.recommendation.cleanComparableCount} used
              </div>
            </div>

            {hasSnapshotQuery ? (
              <>
                <div className="mt-5">
                  <ComparableTable listings={snapshot.comparables.core} />
                </div>

                <details className="mt-4 rounded-[24px] border border-black/8 bg-[#faf8f2] p-4">
                  <summary className="cursor-pointer list-none text-sm font-medium text-[#293940]">
                    Not used ({snapshot.comparables.excluded.length})
                  </summary>
                  <div className="mt-4 space-y-3">
                    {snapshot.comparables.excluded.map((listing) => (
                      <div key={listing.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] bg-white px-4 py-3 text-sm">
                        <div>
                          <div className="font-medium text-[#122026]">
                            {listing.year} {listing.make} {listing.model} {listing.variant}
                          </div>
                          <div className="text-[#5a6b74]">
                            {listing.dealerName} • {formatCurrency(listing.askingPrice)} •{" "}
                            {listing.mileageKm == null ? "-" : `${listing.mileageKm.toLocaleString("en-SG")} km`}
                          </div>
                        </div>
                        <div className="rounded-full bg-[#fff1ec] px-3 py-1 text-xs text-[#9f3b1d]">{listing.exclusionReason}</div>
                      </div>
                    ))}
                  </div>
                </details>
              </>
            ) : (
              <div className="mt-5 rounded-[24px] border border-dashed border-black/12 bg-[#faf8f2] px-4 py-10 text-sm text-[#51616c]">
                Best matches will appear here after the first search.
              </div>
            )}
          </section>

          <div className="grid gap-6">
            <section className="rounded-[34px] border border-black/8 bg-white/72 p-6 shadow-[0_24px_70px_rgba(17,31,35,0.08)] backdrop-blur">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs uppercase tracking-[0.28em] text-[#6a7880]">Market pace</p>
                  <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">How this market is moving</h2>
                </div>
              {hasSnapshotQuery ? (
                <div className={`rounded-full px-3 py-2 text-sm font-medium ${velocityClass(snapshot.signals.velocity)}`}>
                  {snapshot.signals.velocity}
                </div>
              ) : null}
            </div>

            {hasSnapshotQuery ? (
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div className="rounded-[24px] bg-[#f4efe7] p-4">
                  <div className="text-xs uppercase tracking-[0.24em] text-[#7d6842]">7-day trend</div>
                  <div className="mt-2 text-3xl font-semibold">{hasSevenDayTrend ? formatPercent(snapshot.signals.trend7dPct) : "Not tracked"}</div>
                  <Sparkline data={snapshot.signals.sevenDaySeries} tone="teal" />
                  {!hasSevenDayTrend ? (
                    <div className="mt-2 text-sm text-[#615646]">Need more tracked live history before a short-term trend can be shown.</div>
                  ) : null}
                </div>
                <div className="rounded-[24px] bg-[#f9ebe6] p-4">
                  <div className="text-xs uppercase tracking-[0.24em] text-[#8a523d]">30-day trend</div>
                  <div className="mt-2 text-3xl font-semibold">{hasThirtyDayTrend ? formatPercent(snapshot.signals.trend30dPct) : "Not tracked"}</div>
                  <Sparkline data={snapshot.signals.thirtyDaySeries} tone="rust" />
                  {!hasThirtyDayTrend ? (
                    <div className="mt-2 text-sm text-[#6a5146]">Need more tracked live history before a month trend can be shown.</div>
                  ) : null}
                </div>
                <div className="rounded-[24px] bg-[#e9f4f2] p-4">
                  <div className="text-xs uppercase tracking-[0.24em] text-[#286355]">Average days live</div>
                  <div className="mt-2 text-3xl font-semibold">
                    {snapshot.signals.averageDaysLive > 0 ? numberFormatter.format(snapshot.signals.averageDaysLive) : "—"}
                  </div>
                  <div className="mt-2 text-sm text-[#365c54]">Lower means similar cars are moving faster.</div>
                </div>
                <div className="rounded-[24px] bg-[#eef2f5] p-4">
                  <div className="text-xs uppercase tracking-[0.24em] text-[#56646d]">COE note</div>
                  <div className="mt-2 text-sm leading-6 text-[#33444d]">{snapshot.signals.coeFlag}</div>
                </div>
              </div>
            ) : (
              <div className="mt-5 rounded-[24px] border border-dashed border-black/12 bg-[#faf8f2] px-4 py-10 text-sm text-[#51616c]">
                Market pace appears after a live search returns comparable listings.
              </div>
            )}
          </section>

            <section className="rounded-[34px] border border-black/8 bg-white/72 p-6 shadow-[0_24px_70px_rgba(17,31,35,0.08)] backdrop-blur">
              <p className="text-xs uppercase tracking-[0.28em] text-[#6a7880]">Trim mix</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">Similar trims in view</h2>

              {hasSnapshotQuery ? (
                <div className="mt-5 space-y-3">
                  {snapshot.variants.map((variant) => (
                    <div key={variant.variant} className="flex items-center justify-between gap-4 rounded-[22px] bg-[#111f23] px-4 py-4 text-white">
                      <div>
                        <div className="font-medium">{variant.variant}</div>
                        <div className="text-sm text-white/62">{variant.count} listings survived the filters</div>
                      </div>
                      <div className="text-right">
                        <div className="text-sm text-white/54">Median depreciation</div>
                        <div className="font-medium">{formatDepreciation(variant.medianDepreciation)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-5 rounded-[24px] border border-dashed border-black/12 bg-[#faf8f2] px-4 py-10 text-sm text-[#51616c]">
                  Similar trims will appear here after the first search.
                </div>
              )}
            </section>
          </div>
        </div>

        <div className="order-4 grid gap-6 xl:grid-cols-[0.85fr_1.15fr]">
          <section className="rounded-[34px] border border-black/8 bg-white/72 p-6 shadow-[0_24px_70px_rgba(17,31,35,0.08)] backdrop-blur">
            <p className="text-xs uppercase tracking-[0.28em] text-[#6a7880]">Past deals</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">Recent history</h2>

            {hasSnapshotQuery ? (
              <div className="mt-5 grid gap-3">
                <div className="rounded-[24px] bg-[#111f23] p-4 text-white">
                  <div className="text-xs uppercase tracking-[0.24em] text-white/52">Typical buy price</div>
                  <div className="mt-2 text-3xl font-semibold">
                    {hasHistoricalDeals ? formatCurrency(snapshot.historical.medianPurchasePrice) : "—"}
                  </div>
                </div>
                <div className="rounded-[24px] bg-[#f4efe7] p-4">
                  <div className="text-xs uppercase tracking-[0.24em] text-[#7d6842]">Average gross margin</div>
                  <div className="mt-2 text-3xl font-semibold">
                    {hasHistoricalDeals ? formatCurrency(snapshot.historical.averageMargin) : "—"}
                  </div>
                </div>
                <div className="rounded-[24px] bg-[#e9f4f2] p-4">
                  <div className="text-xs uppercase tracking-[0.24em] text-[#286355]">Average holding days</div>
                  <div className="mt-2 text-3xl font-semibold">
                    {hasHistoricalDeals ? numberFormatter.format(snapshot.historical.averageHoldingDays) : "—"}
                  </div>
                </div>
                <div className="rounded-[24px] bg-[#eef2f5] p-4">
                  <div className="text-xs uppercase tracking-[0.24em] text-[#56646d]">Best spec</div>
                  <div className="mt-2 text-xl font-semibold text-[#122026]">
                    {hasHistoricalDeals ? snapshot.historical.strongestSpec : "No tracked deal history yet"}
                  </div>
                  <div className="mt-2 text-sm text-[#53636d]">
                    {hasHistoricalDeals
                      ? `${snapshot.historical.units} past deal${snapshot.historical.units === 1 ? "" : "s"} in this view.`
                      : "Past-deal metrics will appear once this model has recorded transactions in the dashboard history."}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-5 rounded-[24px] border border-dashed border-black/12 bg-[#faf8f2] px-4 py-10 text-sm text-[#51616c]">
                Past-deal context appears after a model has been searched and matched to dashboard history.
              </div>
            )}
          </section>

          <section className="rounded-[34px] border border-black/8 bg-white/72 p-6 shadow-[0_24px_70px_rgba(17,31,35,0.08)] backdrop-blur">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.28em] text-[#6a7880]">Watchlist</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em]">Saved models</h2>
              </div>
              <div className="rounded-full bg-[#eef2f5] px-3 py-2 text-sm text-[#44525c]">
                {watchlist.length} tracked models
              </div>
            </div>

            <div className="mt-5 grid gap-3 md:grid-cols-2">
              {watchlist.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => loadWatchlistItem(item)}
                  className="rounded-[24px] border border-black/8 bg-[#faf8f2] p-4 text-left transition hover:border-[#0f7667]/24 hover:bg-[#f7f9f6]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-medium text-[#122026]">{item.label}</div>
                      <div className="mt-1 text-sm text-[#55656f]">
                        Target at or below {formatDepreciation(item.targetDepreciation)}
                      </div>
                      {item.savedQuery ? (
                        <div className="mt-2 text-xs text-[#6a7880]">
                          {item.savedQuery.year === "" ? "Year needed" : item.savedQuery.year}
                          {item.savedQuery.variant ? ` • ${item.savedQuery.variant}` : ""}
                        </div>
                      ) : null}
                    </div>
                    <div className={`rounded-full px-3 py-1 text-xs font-medium ${velocityClass(item.velocity)}`}>
                      {item.velocity}
                    </div>
                  </div>
                  <div className="mt-4 text-xs uppercase tracking-[0.22em] text-[#7c6d5e]">Last update</div>
                  <div className="mt-1 text-sm text-[#42525b]">{formatTime(item.lastAlert)}</div>
                  <div className="mt-3 text-xs font-medium uppercase tracking-[0.2em] text-[#0f7667]">Click to load</div>
                </button>
              ))}
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
