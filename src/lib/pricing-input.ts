import { MODEL_ALIASES } from "@/lib/vehicle-aliases";
import { VEHICLE_CATALOG } from "@/lib/vehicle-catalog";
import type { PricingQuery } from "@/lib/types";
import { findBestVariantMatch } from "@/lib/variant-normalization";

const GENERIC_MODEL_VALUES = new Set(["class", "model", "range", "series"]);
const MAX_YEAR = new Date().getUTCFullYear() + 1;
const MIN_YEAR = 1980;

type ResolutionResult = {
  corrected: boolean;
  suggestions: string[];
  value: string;
};

export class PricingInputError extends Error {
  status: number;

  constructor(message: string, status = 422) {
    super(message);
    this.name = "PricingInputError";
    this.status = status;
  }
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function compact(value: string) {
  return normalize(value).replace(/\s+/g, "");
}

function damerauLevenshteinDistance(left: string, right: string) {
  const leftLength = left.length;
  const rightLength = right.length;

  if (leftLength === 0) {
    return rightLength;
  }

  if (rightLength === 0) {
    return leftLength;
  }

  const matrix = Array.from({ length: leftLength + 1 }, () => new Array(rightLength + 1).fill(0));

  for (let index = 0; index <= leftLength; index += 1) {
    matrix[index]![0] = index;
  }

  for (let index = 0; index <= rightLength; index += 1) {
    matrix[0]![index] = index;
  }

  for (let row = 1; row <= leftLength; row += 1) {
    for (let column = 1; column <= rightLength; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      matrix[row]![column] = Math.min(
        matrix[row - 1]![column]! + 1,
        matrix[row]![column - 1]! + 1,
        matrix[row - 1]![column - 1]! + cost,
      );

      if (
        row > 1 &&
        column > 1 &&
        left[row - 1] === right[column - 2] &&
        left[row - 2] === right[column - 1]
      ) {
        matrix[row]![column] = Math.min(matrix[row]![column]!, matrix[row - 2]![column - 2]! + cost);
      }
    }
  }

  return matrix[leftLength]![rightLength]!;
}

function similarity(left: string, right: string) {
  const normalizedLeft = compact(left);
  const normalizedRight = compact(right);

  if (!normalizedLeft || !normalizedRight) {
    return 0;
  }

  if (normalizedLeft === normalizedRight) {
    return 1;
  }

  const distance = damerauLevenshteinDistance(normalizedLeft, normalizedRight);
  return 1 - distance / Math.max(normalizedLeft.length, normalizedRight.length);
}

function isSpecificRawModel(value: string) {
  const normalized = normalize(value);
  if (!normalized || GENERIC_MODEL_VALUES.has(normalized)) {
    return false;
  }

  return normalized.length >= 3 && (normalized.includes(" ") || /\d/.test(normalized) || /[-/]/.test(value));
}

function titleCaseSuggestions(values: string[]) {
  return [...new Set(values.filter(Boolean))].slice(0, 3);
}

function scoreCandidate(input: string, candidate: string) {
  const normalizedInput = normalize(input);
  const normalizedCandidate = normalize(candidate);
  const compactInput = compact(input);
  const compactCandidate = compact(candidate);

  if (!normalizedInput || !normalizedCandidate) {
    return 0;
  }

  if (normalizedInput === normalizedCandidate || compactInput === compactCandidate) {
    return 1;
  }

  if (
    normalizedCandidate.startsWith(normalizedInput) ||
    normalizedInput.startsWith(normalizedCandidate) ||
    compactCandidate.startsWith(compactInput) ||
    compactInput.startsWith(compactCandidate)
  ) {
    return 0.92 - Math.abs(compactCandidate.length - compactInput.length) * 0.01;
  }

  return similarity(input, candidate);
}

function isRecoverableFatFinger(input: string, candidate: string) {
  const normalizedInput = compact(input);
  const normalizedCandidate = compact(candidate);

  if (!normalizedInput || !normalizedCandidate) {
    return false;
  }

  const distance = damerauLevenshteinDistance(normalizedInput, normalizedCandidate);
  if (distance > 2) {
    return false;
  }

  if (normalizedInput.length <= 6 || /\d/.test(normalizedInput) || /\d/.test(normalizedCandidate)) {
    return true;
  }

  return similarity(input, candidate) >= 0.8;
}

function resolveValue(
  input: string,
  candidates: string[],
  label: string,
  allowSpecificRaw = false,
): ResolutionResult {
  const trimmedInput = input.trim();
  const normalizedInput = normalize(trimmedInput);
  const compactInput = compact(trimmedInput);

  if (!trimmedInput) {
    throw new PricingInputError(`Enter a ${label}.`);
  }

  const exact = candidates.find(
    (candidate) => normalize(candidate) === normalizedInput || compact(candidate) === compactInput,
  );

  if (exact) {
    return {
      corrected: exact !== trimmedInput,
      suggestions: [],
      value: exact,
    };
  }

  const prefixMatches = candidates.filter((candidate) => {
    const normalizedCandidate = normalize(candidate);
    const compactCandidate = compact(candidate);
    return (
      normalizedCandidate.startsWith(normalizedInput) ||
      compactCandidate.startsWith(compactInput) ||
      normalizedInput.startsWith(normalizedCandidate)
    );
  });

  if (prefixMatches.length === 1) {
    return {
      corrected: true,
      suggestions: [],
      value: prefixMatches[0]!,
    };
  }

  if (prefixMatches.length > 1 && (normalizedInput.length <= 5 || GENERIC_MODEL_VALUES.has(normalizedInput))) {
    throw new PricingInputError(
      `“${trimmedInput}” is too broad. Try ${titleCaseSuggestions(prefixMatches).join(", ")}.`,
    );
  }

  const ranked = candidates
    .map((candidate) => ({
      candidate,
      score: scoreCandidate(trimmedInput, candidate),
    }))
    .sort((left, right) => right.score - left.score);

  const best = ranked[0];
  const second = ranked[1];
  if (best && best.score >= 0.82 && (!second || best.score - second.score >= 0.05)) {
    return {
      corrected: true,
      suggestions: [],
      value: best.candidate,
    };
  }

  if (
    best &&
    best.score >= 0.75 &&
    (!second || best.score - second.score >= 0.2) &&
    isRecoverableFatFinger(trimmedInput, best.candidate)
  ) {
    return {
      corrected: true,
      suggestions: [],
      value: best.candidate,
    };
  }

  if (allowSpecificRaw && isSpecificRawModel(trimmedInput) && (!best || best.score < 0.72)) {
    return {
      corrected: false,
      suggestions: [],
      value: trimmedInput,
    };
  }

  const suggestions = titleCaseSuggestions(prefixMatches.length > 0 ? prefixMatches : ranked.map((entry) => entry.candidate));
  if (suggestions.length > 0) {
    throw new PricingInputError(`Couldn’t recognise that ${label}. Try ${suggestions.join(", ")}.`);
  }

  throw new PricingInputError(`Couldn’t recognise that ${label}.`);
}

function resolveModelValue(
  input: string,
  candidates: string[],
  aliasLookup: Record<string, string[]> = {},
  allowSpecificRaw = false,
): ResolutionResult {
  const trimmedInput = input.trim();
  const normalizedInput = normalize(trimmedInput);
  const compactInput = compact(trimmedInput);

  if (!trimmedInput) {
    throw new PricingInputError("Enter a model.");
  }

  const expanded = candidates.flatMap((candidate) => {
    const aliases = aliasLookup[candidate] ?? [];
    return [{ candidate, match: candidate }, ...aliases.map((alias) => ({ candidate, match: alias }))];
  });

  const exact = expanded.find(
    ({ candidate, match }) =>
      normalize(match) === normalizedInput ||
      compact(match) === compactInput ||
      normalize(candidate) === normalizedInput ||
      compact(candidate) === compactInput,
  );

  if (exact) {
    return {
      corrected: exact.candidate !== trimmedInput,
      suggestions: [],
      value: exact.candidate,
    };
  }

  const prefixMatches = [...new Set(
    expanded
      .filter(({ candidate, match }) => {
        const normalizedCandidate = normalize(candidate);
        const compactCandidate = compact(candidate);
        const normalizedMatch = normalize(match);
        const compactMatch = compact(match);

        return (
          normalizedCandidate.startsWith(normalizedInput) ||
          compactCandidate.startsWith(compactInput) ||
          normalizedInput.startsWith(normalizedCandidate) ||
          normalizedMatch.startsWith(normalizedInput) ||
          compactMatch.startsWith(compactInput) ||
          normalizedInput.startsWith(normalizedMatch)
        );
      })
      .map(({ candidate }) => candidate),
  )];

  if (prefixMatches.length === 1) {
    return {
      corrected: true,
      suggestions: [],
      value: prefixMatches[0]!,
    };
  }

  if (prefixMatches.length > 1 && (normalizedInput.length <= 5 || GENERIC_MODEL_VALUES.has(normalizedInput))) {
    throw new PricingInputError(
      `“${trimmedInput}” is too broad. Try ${titleCaseSuggestions(prefixMatches).join(", ")}.`,
    );
  }

  const ranked = expanded
    .map(({ candidate, match }) => ({
      candidate,
      score: scoreCandidate(trimmedInput, match),
    }))
    .sort((left, right) => right.score - left.score);

  const best = ranked[0];
  const second = ranked.find((entry) => entry.candidate !== best?.candidate && entry.score > 0);

  if (best && best.score >= 0.82 && (!second || best.score - second.score >= 0.05)) {
    return {
      corrected: true,
      suggestions: [],
      value: best.candidate,
    };
  }

  if (
    best &&
    best.score >= 0.75 &&
    (!second || best.score - second.score >= 0.2) &&
    isRecoverableFatFinger(trimmedInput, best.candidate)
  ) {
    return {
      corrected: true,
      suggestions: [],
      value: best.candidate,
    };
  }

  if (allowSpecificRaw && isSpecificRawModel(trimmedInput) && (!best || best.score < 0.72)) {
    return {
      corrected: false,
      suggestions: [],
      value: trimmedInput,
    };
  }

  const suggestions = titleCaseSuggestions(
    prefixMatches.length > 0 ? prefixMatches : ranked.map((entry) => entry.candidate),
  );
  if (suggestions.length > 0) {
    throw new PricingInputError(`Couldn’t recognise that model. Try ${suggestions.join(", ")}.`);
  }

  throw new PricingInputError("Couldn’t recognise that model.");
}

function stripAliasTokens(value: string, alias: string) {
  const normalizedAlias = normalize(alias)
    .split(/\s+/)
    .map((token) => compact(token))
    .filter(Boolean);
  const words = value.trim().split(/\s+/).filter(Boolean);

  if (!normalizedAlias.length || !words.length) {
    return value.trim();
  }

  const normalizedWords = words.map((word) => compact(word));

  for (let index = 0; index <= normalizedWords.length - normalizedAlias.length; index += 1) {
    const slice = normalizedWords.slice(index, index + normalizedAlias.length);
    const joinedSlice = slice.join("");
    const joinedAlias = normalizedAlias.join("");

    if (joinedSlice === joinedAlias || similarity(joinedSlice, joinedAlias) >= 0.82) {
      return words
        .filter((_, wordIndex) => wordIndex < index || wordIndex >= index + normalizedAlias.length)
        .join(" ")
        .trim();
    }
  }

  return value.trim();
}

function deriveVariantFromModelInput(
  rawModelInput: string,
  resolvedModel: string,
  modelAliases: string[],
  variantCatalog: string[],
) {
  if (!rawModelInput.trim() || !variantCatalog.length) {
    return "";
  }

  const aliasCandidates = [resolvedModel, ...modelAliases].filter(Boolean);
  const bestAlias = aliasCandidates
    .map((alias) => ({
      alias,
      score:
        compact(rawModelInput).includes(compact(alias)) || compact(alias).includes(compact(rawModelInput))
          ? 1 + compact(alias).length / 100
          : scoreCandidate(rawModelInput, alias),
    }))
    .sort((left, right) => right.score - left.score)[0]?.alias;

  const strippedInput = bestAlias ? stripAliasTokens(rawModelInput, bestAlias) : rawModelInput.trim();
  const aliasVariantSeed = bestAlias ? stripAliasTokens(bestAlias, resolvedModel) : "";
  const candidate = strippedInput || aliasVariantSeed;
  const variantMatch = findBestVariantMatch(candidate || rawModelInput, variantCatalog);

  return variantMatch && variantMatch.score >= 0.5 ? variantMatch.variant : "";
}

export function resolvePricingQueryInput(query: Partial<PricingQuery>) {
  const makeInput = query.make?.trim() ?? "";
  const modelInput = query.model?.trim() ?? "";
  const rawYear = query.year;
  const year =
    rawYear === "" || rawYear == null ? Number.NaN : typeof rawYear === "number" ? rawYear : Number(rawYear);

  if (!makeInput || !modelInput) {
    throw new PricingInputError("Enter a make and model, or upload a vehicle document.");
  }

  if (!Number.isFinite(year) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new PricingInputError("Enter a valid original registration year.");
  }

  const makeCatalog = VEHICLE_CATALOG.map((entry) => entry.make);
  const makeResolution = resolveValue(makeInput, makeCatalog, "make");
  const makeEntry = VEHICLE_CATALOG.find((entry) => entry.make === makeResolution.value);
  const modelCatalog = makeEntry?.models.map((entry) => entry.model) ?? [];
  const modelAliasLookup = MODEL_ALIASES[makeResolution.value] ?? {};
  const modelResolution = resolveModelValue(modelInput, modelCatalog, modelAliasLookup, true);
  const variantCatalog = makeEntry?.models.find((entry) => entry.model === modelResolution.value)?.variants ?? [];
  const rawVariant = query.variant?.trim() ?? "";
  const impliedVariant = rawVariant
    ? ""
    : deriveVariantFromModelInput(modelInput, modelResolution.value, modelAliasLookup[modelResolution.value] ?? [], variantCatalog);
  const variantResolution = rawVariant ? findBestVariantMatch(rawVariant, variantCatalog) : null;
  const resolvedVariant = rawVariant
    ? variantResolution && variantResolution.score >= 0.62
      ? variantResolution.variant
      : rawVariant
    : impliedVariant;

  const resolvedQuery: PricingQuery = {
    includeNearExpiry: Boolean(query.includeNearExpiry),
    make: makeResolution.value,
    maxMileageKm: Number.isFinite(query.maxMileageKm) ? Number(query.maxMileageKm) : 120000,
    maxOwners: Number.isFinite(query.maxOwners) ? Number(query.maxOwners) : 3,
    model: modelResolution.value,
    sellerType: query.sellerType ?? "all",
    variant: resolvedVariant,
    year,
  };

  const corrections = [];
  if (makeResolution.corrected || modelResolution.corrected) {
    corrections.push(`Search adjusted to ${resolvedQuery.make} ${resolvedQuery.model}.`);
  }

  if (rawVariant && resolvedVariant && rawVariant !== resolvedVariant) {
    corrections.push(`Variant adjusted to ${resolvedVariant}.`);
  }

  return {
    correctionNotes: corrections,
    query: resolvedQuery,
  };
}
