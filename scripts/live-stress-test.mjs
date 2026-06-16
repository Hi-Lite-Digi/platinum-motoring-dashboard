#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";

const BASE_URL = "https://www.sgcarmart.com";
const DEFAULT_DASHBOARD_API = "https://codex-deploy-live-20260511.vercel.app/api/pricing";
const DEFAULT_HEADERS = {
  "accept-language": "en-SG,en;q=0.9",
  "cache-control": "no-cache",
  pragma: "no-cache",
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
};
const MODEL_STOP_WORDS = new Set([
  "mild",
  "hybrid",
  "electric",
  "diesel",
  "petrol",
  "turbo",
  "sunroof",
  "premium",
  "plus",
  "edition",
  "tiptronic",
  "tip",
  "pdk",
  "cvt",
  "dct",
  "quattro",
  "4matic",
  "4wd",
  "awd",
  "facelift",
  "new",
  "coe",
  "till",
  "manual",
  "auto",
]);
const GENERIC_MODEL_TOKENS = new Set(["model", "range", "class", "series"]);

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const raw = process.argv.find((entry) => entry.startsWith(prefix));
  return raw ? raw.slice(prefix.length) : fallback;
}

function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function compact(value) {
  return normalize(value).replace(/\s+/g, "");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toNumber(value) {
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

function parseYear(value) {
  const match = String(value ?? "").match(/(\d{4})$/);
  return match ? Number(match[1]) : null;
}

function parseMileageKm(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  const match = value.match(/([\d,]+)\s*km/i);
  return match ? Number(match[1].replace(/,/g, "")) : toNumber(value);
}

function parseOwnerCount(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return null;
  }

  const match = value.match(/\d+/);
  return match ? Number(match[0]) : null;
}

function extractBalancedBlock(text, startIndex) {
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

function decodeNextFlightText(html) {
  const segments = [...html.matchAll(/<script>self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)<\/script>/g)];
  return segments
    .map((match) => {
      try {
        return JSON.parse(`"${match[1]}"`);
      } catch {
        return "";
      }
    })
    .join("");
}

function extractObjectAfterMarker(text, marker) {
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
    return JSON.parse(block);
  } catch {
    return null;
  }
}

function isListingSummaryShape(value) {
  if (!value || typeof value !== "object") {
    return false;
  }

  return (
    typeof value.id === "number" &&
    typeof value.link === "string" &&
    value.link.includes("/used-cars/info/") &&
    typeof value.car_model === "string" &&
    typeof value.make === "string" &&
    typeof value.model === "string"
  );
}

function extractListingSummaries(flightText) {
  const summaries = new Map();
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
      const parsed = JSON.parse(block);
      if (!isListingSummaryShape(parsed)) {
        continue;
      }

      summaries.set(parsed.id, {
        aid: parsed.id,
        carModel: String(parsed.car_model),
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

function matchesModelText(sourceText, queryModel) {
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

function buildListingPageUrl(query, page = 1) {
  const searchParams = new URLSearchParams({
    avl: "a",
    q: [query.make, query.model].filter(Boolean).join(" "),
  });

  if (query.year != null) {
    searchParams.set("fr", String(Math.max(1980, query.year - 1)));
    searchParams.set("to", String(query.year + 1));
  }

  if (page > 1) {
    searchParams.set("page", String(page));
  }

  return `${BASE_URL}/used-cars/listing?${searchParams.toString()}`;
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: DEFAULT_HEADERS,
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }

  return response.text();
}

async function fetchSearchSummaries(query, pages = 1) {
  const summaries = [];

  for (let page = 1; page <= pages; page += 1) {
    const html = await fetchText(buildListingPageUrl(query, page));
    summaries.push(...extractListingSummaries(decodeNextFlightText(html)));
  }

  return summaries;
}

function isPassengerLike(summary) {
  const text = `${summary.make} ${summary.carModel}`.toLowerCase();
  return !/(truck|canter|dyna|double-cab|van|bus|minibus|deliver|fuso)/i.test(text);
}

function deriveUserLikeModel(summary) {
  const baseModel = summary.model.trim();
  if (baseModel && !GENERIC_MODEL_TOKENS.has(normalize(baseModel))) {
    return baseModel;
  }

  const remainder = summary.carModel
    .replace(new RegExp(`^${escapeRegExp(summary.make)}\\s+`, "i"), "")
    .replace(/\([^)]*\)/g, "")
    .trim();
  const tokens = remainder.split(/\s+/).filter(Boolean);
  const collected = [];

  for (const token of tokens) {
    const normalizedToken = compact(token);
    if (!collected.length) {
      collected.push(token);
      continue;
    }

    if (MODEL_STOP_WORDS.has(normalizedToken) || /^\d\.\d/.test(token) || /^\d{3,4}cc$/i.test(token)) {
      break;
    }

    collected.push(token);

    if (collected.length >= 4) {
      break;
    }
  }

  return collected.join(" ").trim() || baseModel || summary.carModel;
}

function difficultyScore(summary) {
  let score = 0;
  const text = `${summary.make} ${summary.model} ${summary.carModel}`;

  if (/[- ]/.test(summary.make)) {
    score += 2;
  }

  if (/\d/.test(summary.model) || /\d/.test(summary.carModel)) {
    score += 2;
  }

  if (/gt-r|gtr|e-hybrid|mild hybrid|amg|m sport|quattro|4matic|tiptronic|pdk|cabriolet|coupe|roadster/i.test(text)) {
    score += 3;
  }

  if (summary.price != null && summary.price >= 180000) {
    score += 1;
  }

  if (summary.depreciation != null && summary.depreciation >= 30000) {
    score += 1;
  }

  if (GENERIC_MODEL_TOKENS.has(normalize(summary.model))) {
    score += 2;
  }

  return score;
}

function selectSubjects(summaries, targetCount) {
  const candidates = summaries
    .map((summary) => ({
      ...summary,
      year: parseYear(summary.firstRegistrationDate ?? summary.registrationDate),
      queryModel: deriveUserLikeModel(summary),
      difficulty: difficultyScore(summary),
    }))
    .filter((summary) => summary.year != null && summary.price != null && summary.depreciation != null && isPassengerLike(summary));

  candidates.sort((left, right) => {
    return (
      right.difficulty - left.difficulty ||
      (right.depreciation ?? 0) - (left.depreciation ?? 0) ||
      (right.price ?? 0) - (left.price ?? 0)
    );
  });

  const selected = [];
  const byMake = new Map();
  const seenModelKey = new Set();

  for (const summary of candidates) {
    if (selected.length >= targetCount) {
      break;
    }

    const makeCount = byMake.get(summary.make) ?? 0;
    const modelKey = `${normalize(summary.make)}|${normalize(summary.queryModel)}|${summary.year}`;
    if (makeCount >= 4 || seenModelKey.has(modelKey)) {
      continue;
    }

    byMake.set(summary.make, makeCount + 1);
    seenModelKey.add(modelKey);
    selected.push(summary);
  }

  return selected;
}

function getTruthPool(listings, query) {
  const matched = listings.filter((listing) => {
    return normalize(listing.make) === normalize(query.make) && matchesModelText(listing.carModel, query.model);
  });
  const exactYear = matched.filter((listing) => parseYear(listing.firstRegistrationDate ?? listing.registrationDate) === query.year);
  const nearbyYear = matched.filter((listing) => Math.abs((parseYear(listing.firstRegistrationDate ?? listing.registrationDate) ?? 0) - query.year) <= 1);
  const usableExactYear = exactYear.filter((listing) => (listing.price ?? 0) > 0 && (listing.depreciation ?? 0) > 0);
  const usableNearbyYear = nearbyYear.filter((listing) => (listing.price ?? 0) > 0 && (listing.depreciation ?? 0) > 0);

  if (usableExactYear.length >= 3) {
    return usableExactYear;
  }

  if (usableExactYear.length > 0) {
    return usableNearbyYear.length > usableExactYear.length ? usableNearbyYear : usableExactYear;
  }

  return usableNearbyYear;
}

function sortByDepreciationThenPrice(left, right) {
  return (left.depreciation ?? Number.POSITIVE_INFINITY) - (right.depreciation ?? Number.POSITIVE_INFINITY) || (left.price ?? Number.POSITIVE_INFINITY) - (right.price ?? Number.POSITIVE_INFINITY);
}

async function fetchListingTag(listingUrl) {
  try {
    const html = await fetchText(listingUrl);
    const flightText = decodeNextFlightText(html);
    const detailData = extractObjectAfterMarker(flightText, "\"ucInfoDetailData\":{\"success\":true,\"data\":");
    const pageData =
      extractObjectAfterMarker(flightText, "\"ucInfoPageData\":{\"success\":true,\"data\":") ??
      extractObjectAfterMarker(flightText, "\"ucInfoDetailTopData\":{\"success\":true,\"data\":");
    const adText = `${pageData?.ad_type_text?.desktop?.text ?? ""} ${pageData?.ad_type_text?.mobile?.text ?? ""} ${detailData?.category ?? ""}`.toLowerCase();

    if (detailData?.is_spotlight) {
      return "spotlight";
    }

    if (detailData?.is_starad) {
      return "star";
    }

    if (adText.includes("premium")) {
      return "premium";
    }

    return "organic";
  } catch {
    return "unknown";
  }
}

async function callDashboard(apiUrl, query) {
  const startedAt = Date.now();
  const response = await fetch(apiUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      ...query,
      includeNearExpiry: false,
      maxMileageKm: 120000,
      maxOwners: 3,
      sellerType: "all",
      variant: "",
    }),
  });
  const elapsedMs = Date.now() - startedAt;
  const json = await response.json().catch(() => ({}));
  return {
    elapsedMs,
    ok: response.ok,
    payload: json,
    status: response.status,
  };
}

async function benchmarkSubject(subject, apiUrl) {
  const query = {
    make: subject.make,
    model: subject.queryModel,
    year: subject.year,
  };

  const [truthListings, dashboard] = await Promise.all([fetchSearchSummaries(query, 1), callDashboard(apiUrl, query)]);
  const truthPool = getTruthPool(truthListings, query).sort(sortByDepreciationThenPrice);
  const truthLowest = truthPool[0] ?? null;
  const truthTop3 = truthPool.slice(0, 3);
  const dashboardCore = Array.isArray(dashboard.payload?.comparables?.core) ? dashboard.payload.comparables.core : [];
  const dashboardIds = new Set(dashboardCore.map((listing) => String(listing.id)));
  const issues = [];
  const notes = [];

  if (!dashboard.ok) {
    issues.push("api_error");
  }

  if (dashboard.ok && truthPool.length > 0 && (dashboard.payload?.recommendation?.cleanComparableCount ?? 0) === 0) {
    issues.push("no_results_despite_truth");
  }

  if (dashboard.ok && truthLowest && (dashboard.payload?.recommendation?.cleanComparableCount ?? 0) > 0) {
    const dashboardDepreciation = Number(dashboard.payload?.recommendation?.medianDepreciation ?? 0);

    if (dashboardDepreciation > truthLowest.depreciation * 1.18) {
      issues.push("benchmark_above_visible_floor");
    }

    if (!dashboardIds.has(String(truthLowest.aid))) {
      notes.push("visible_floor_missing_from_core");
    }
  }

  if (dashboard.ok && dashboardCore.length > 0) {
    const wrongModelRows = dashboardCore.filter(
      (listing) => normalize(listing.make) !== normalize(query.make) || !matchesModelText(`${listing.model} ${listing.variant}`, query.model),
    );

    if (wrongModelRows.length > 0) {
      issues.push("broad_or_wrong_model_match");
    }
  }

  let floorTag = null;
  if ((issues.includes("no_results_despite_truth") || issues.includes("benchmark_above_visible_floor")) && truthLowest?.link) {
    floorTag = await fetchListingTag(truthLowest.link);
    if (floorTag === "star" || floorTag === "spotlight") {
      notes.push(`visible_floor_is_${floorTag}`);
      const nextIssues = issues.filter((issue) => issue !== "benchmark_above_visible_floor");
      issues.length = 0;
      issues.push(...nextIssues);
    }
  }

  return {
    dashboard: {
      cleanComparableCount: Number(dashboard.payload?.recommendation?.cleanComparableCount ?? 0),
      confidence: dashboard.payload?.recommendation?.confidence ?? null,
      elapsedMs: dashboard.elapsedMs,
      lowestCoreAsk: dashboardCore[0]?.askingPrice ?? null,
      medianDepreciation: dashboard.payload?.recommendation?.medianDepreciation ?? null,
      status: dashboard.status,
      topCoreIds: dashboardCore.slice(0, 3).map((listing) => String(listing.id)),
    },
    issues,
    notes,
    query,
    subject: {
      aid: subject.aid,
      carModel: subject.carModel,
      difficulty: subject.difficulty,
      make: subject.make,
      queryModel: subject.queryModel,
      summaryModel: subject.model,
      year: subject.year,
    },
    truth: {
      floorTag,
      lowest: truthLowest
        ? {
            aid: String(truthLowest.aid),
            depreciation: truthLowest.depreciation,
            link: truthLowest.link,
            price: truthLowest.price,
            registrationDate: truthLowest.registrationDate,
          }
        : null,
      poolCount: truthPool.length,
      sample: truthTop3.map((listing) => ({
        aid: String(listing.aid),
        depreciation: listing.depreciation,
        price: listing.price,
        registrationDate: listing.registrationDate,
      })),
    },
  };
}

function mutateText(value) {
  const trimmed = value.trim();
  if (trimmed.length <= 3) {
    return `${trimmed}x`;
  }

  const mid = Math.floor(trimmed.length / 2);
  return `${trimmed.slice(0, mid - 1)}${trimmed[mid]}${trimmed[mid - 1]}${trimmed.slice(mid + 1)}`;
}

async function benchmarkTypos(subjects, apiUrl, limit) {
  const typoSubjects = subjects.slice(0, limit);
  const results = [];

  for (const subject of typoSubjects) {
    const makeTypo = mutateText(subject.query.make);
    const modelTypo = mutateText(subject.query.model);
    const typoQuery = {
      make: makeTypo,
      model: modelTypo,
      year: subject.query.year,
    };
    const [canonical, typo] = await Promise.all([callDashboard(apiUrl, subject.query), callDashboard(apiUrl, typoQuery)]);
    const canonicalDataset = normalize(canonical.payload?.matchedDataset ?? "");
    const typoDataset = normalize(typo.payload?.matchedDataset ?? "");
    const sameDestination = canonicalDataset && typoDataset && canonicalDataset === typoDataset;
    const cleanError = !typo.ok && typeof typo.payload?.error === "string";
    const defaultLeak =
      normalize(typo.payload?.query?.make ?? "") === "toyota" &&
      normalize(typo.payload?.query?.model ?? "") === "alphard";

    results.push({
      canonicalQuery: subject.query,
      cleanError,
      defaultLeak,
      sameDestination,
      typoPayload: typo.payload,
      typoQuery,
      typoStatus: typo.status,
    });
  }

  return results;
}

async function benchmarkNonsense(apiUrl) {
  const cases = [
    { make: "Asdf", model: "Qwer", year: 2020 },
    { make: "Mercedes-Benz", model: "Zzzzz", year: 2020 },
    { make: "Toytoa", model: "Alphqrd", year: 2021 },
    { make: "Land Rover", model: "Range", year: 2020 },
    { make: "Tesla", model: "Model", year: 2023 },
  ];

  const results = [];
  for (const query of cases) {
    const response = await callDashboard(apiUrl, query);
    const defaultLeak =
      normalize(response.payload?.query?.make ?? "") === "toyota" &&
      normalize(response.payload?.query?.model ?? "") === "alphard";

    results.push({
      defaultLeak,
      payload: response.payload,
      query,
      status: response.status,
    });
  }

  return results;
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });

  await Promise.all(runners);
  return results;
}

function summarizeBaseline(results) {
  const total = results.length;
  const withIssues = results.filter((result) => result.issues.length > 0);
  const issueCounts = {};

  for (const result of withIssues) {
    for (const issue of result.issues) {
      issueCounts[issue] = (issueCounts[issue] ?? 0) + 1;
    }
  }

  return {
    issueCounts,
    meanElapsedMs: Math.round(
      results.reduce((sum, result) => sum + (result.dashboard.elapsedMs ?? 0), 0) / Math.max(1, total),
    ),
    total,
    withIssues: withIssues.length,
  };
}

async function main() {
  const subjectCount = Number(getArg("subjects", "50"));
  const seedPages = Number(getArg("seed-pages", "5"));
  const typoCount = Number(getArg("typos", "12"));
  const concurrency = Number(getArg("concurrency", "2"));
  const outputFile =
    getArg("output", "") ||
    path.join(
      process.cwd(),
      "docs",
      `live-stress-test-${new Date().toISOString().slice(0, 10)}.json`,
    );
  const apiUrl = getArg("api", process.env.DASHBOARD_API ?? DEFAULT_DASHBOARD_API);

  console.log(`Using dashboard API: ${apiUrl}`);
  console.log(`Loading SGCarMart seed listings from ${seedPages} page(s)...`);

  const seedSummaries = [];
  for (let page = 1; page <= seedPages; page += 1) {
    const html = await fetchText(`${BASE_URL}/used-cars/listing?avl=a&page=${page}`);
    const pageSummaries = extractListingSummaries(decodeNextFlightText(html));
    console.log(`  page ${page}: ${pageSummaries.length} listing summaries`);
    seedSummaries.push(...pageSummaries);
  }

  const subjects = selectSubjects(seedSummaries, subjectCount);
  console.log(`Selected ${subjects.length} rigorous test subject(s).`);

  const baseline = await mapWithConcurrency(subjects, concurrency, async (subject, index) => {
    const result = await benchmarkSubject(subject, apiUrl);
    console.log(
      `[${String(index + 1).padStart(2, "0")}/${subjects.length}] ${subject.make} ${subject.queryModel} ${subject.year} -> ${result.issues.join(", ") || "pass"} (${result.dashboard.elapsedMs}ms)`,
    );
    return result;
  });

  const typoResults = await benchmarkTypos(baseline.filter((result) => result.dashboard.status === 200), apiUrl, typoCount);
  const nonsenseResults = await benchmarkNonsense(apiUrl);
  const report = {
    apiUrl,
    baselineSummary: summarizeBaseline(baseline),
    baseline,
    generatedAt: new Date().toISOString(),
    nonsenseResults,
    seedPages,
    subjectCount,
    typoResults,
  };

  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  await fs.writeFile(outputFile, JSON.stringify(report, null, 2));

  console.log("");
  console.log(JSON.stringify(report.baselineSummary, null, 2));
  console.log(`Saved report to ${outputFile}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
