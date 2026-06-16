export type VariantAliasLookup = Record<string, string[]>;

type VariantMatchResult = {
  alias: string;
  score: number;
  variant: string;
};

const BODY_STYLE_TOKENS = new Set([
  "cabriolet",
  "convertible",
  "coupe",
  "estate",
  "grancoupe",
  "hatchback",
  "mpv",
  "roadster",
  "saloon",
  "sedan",
  "shootingbrake",
  "suv",
  "van",
  "wagon",
]);

const TRANSMISSION_TOKENS = new Set([
  "amt",
  "at",
  "auto",
  "automatic",
  "cvt",
  "dct",
  "dsg",
  "gtronic",
  "pdk",
  "tip",
  "tiptronic",
]);

const ENGINE_TECH_TOKENS = new Set([
  "dohc",
  "gdi",
  "mildhybrid",
  "smartstream",
  "tgdi",
  "tfsi",
  "tsi",
  "turbo",
  "vtec",
]);

const PLATFORM_CODE_PATTERN = /^(?:[a-z]{1,4}\d{1,3}[a-z]?|[a-z]{2,5}\d{2,4})$/i;
const DECIMAL_TOKEN_PATTERN = /^\d\.\d$/;
const DECIMAL_WITH_SUFFIX_PATTERN = /^(\d\.\d)([a-z]{1,4})$/;
const HINT_TOKENS = new Set([
  "amg",
  "amgline",
  "electric",
  "grancoupe",
  "hybrid",
  "msport",
  "premiumplus",
  "sunroof",
]);
const SIMPLE_TRIM_TOKENS = new Set([
  "dx",
  "elite",
  "ex",
  "executive",
  "g",
  "gt",
  "gx",
  "luxury",
  "premium",
  "progressive",
  "r",
  "rf",
  "rs",
  "rz",
  "s",
  "sc",
  "si",
  "sport",
  "style",
  "x",
]);

function compact(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function uniqueStrings(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function normalizeSpacing(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeVariantText(value: string) {
  return normalizeSpacing(
    value
      .toLowerCase()
      .replace(/[&]+/g, " and ")
      .replace(/[()[\]|]+/g, " ")
      .replace(/\bgran[\s-]*coupe\b/g, " grancoupe ")
      .replace(/\bgc\b/g, " grancoupe ")
      .replace(/\bm[\s-]*sport\b/g, " msport ")
      .replace(/\bmsport\b/g, " msport ")
      .replace(/\bmspt\b/g, " msport ")
      .replace(/\bamg[\s-]*line\b/g, " amgline ")
      .replace(/\bgt[\s-]*line\b/g, " gtline ")
      .replace(/\bactive[\s-]*tourer\b/g, " activetourer ")
      .replace(/\bhighway[\s-]*star\b/g, " highwaystar ")
      .replace(/\bpremium[\s-]*plus\b/g, " premiumplus ")
      .replace(/\bsun[\s-]*roof\b/g, " sunroof ")
      .replace(/\bmoon[\s-]*roof\b/g, " sunroof ")
      .replace(/\bs\/r\b/g, " sunroof ")
      .replace(/\b7[\s-]*seater\b/g, " 7seater ")
      .replace(/\b8[\s-]*seater\b/g, " 8seater ")
      .replace(/\be[:\s-]*hev\b/g, " hybrid ")
      .replace(/\be[\s-]*power\b/g, " hybrid ")
      .replace(/\bhev\b/g, " hybrid ")
      .replace(/\bev\b/g, " electric ")
      .replace(/\ba\/t\b/g, " automatic ")
      .replace(/\btip\b/g, " tiptronic ")
      .replace(/\b4dr\b/g, " 4door ")
      .replace(/\b2wd\b/g, " 2wd ")
      .replace(/\b4wd\b/g, " 4wd ")
      .replace(/\bawd\b/g, " awd ")
      .replace(/\brwd\b/g, " rwd ")
      .replace(/\bfwd\b/g, " fwd ")
      .replace(/\bd\/ab\b/g, " d ab ")
      .replace(/[^a-z0-9./+-]+/g, " "),
  );
}

function splitVariantToken(token: string) {
  const match = token.match(DECIMAL_WITH_SUFFIX_PATTERN);
  if (!match) {
    return null;
  }

  const [, displacement, suffix] = match;
  return {
    displacement,
    suffix,
  };
}

function tokenizeVariant(value: string) {
  return normalizeVariantText(value)
    .split(/\s+/)
    .filter(Boolean);
}

function expandVariantTokens(tokens: string[]) {
  const expanded = new Set<string>();

  for (const token of tokens) {
    expanded.add(token);

    const split = splitVariantToken(token);
    if (split) {
      expanded.add(split.displacement);
      expanded.add(split.suffix);
    }
  }

  return [...expanded];
}

function isPlatformCodeToken(token: string) {
  if (!PLATFORM_CODE_PATTERN.test(token)) {
    return false;
  }

  if (DECIMAL_TOKEN_PATTERN.test(token) || DECIMAL_WITH_SUFFIX_PATTERN.test(token)) {
    return false;
  }

  return /[a-z]/i.test(token) && /\d/.test(token) && token.length <= 5;
}

function toCoreTokens(value: string) {
  return expandVariantTokens(tokenizeVariant(value)).filter((token) => {
    if (!token) {
      return false;
    }

    if (ENGINE_TECH_TOKENS.has(token)) {
      return false;
    }

    if (TRANSMISSION_TOKENS.has(token)) {
      return false;
    }

    return !isPlatformCodeToken(token);
  });
}

function bodyStyleConflict(leftTokens: string[], rightTokens: string[]) {
  const leftStyles = leftTokens.filter((token) => BODY_STYLE_TOKENS.has(token));
  const rightStyles = rightTokens.filter((token) => BODY_STYLE_TOKENS.has(token));

  if (!leftStyles.length || !rightStyles.length) {
    return false;
  }

  return !leftStyles.some((style) => rightStyles.includes(style));
}

function coreCoverageScore(leftTokens: string[], rightTokens: string[]) {
  if (!leftTokens.length || !rightTokens.length) {
    return 0;
  }

  if (bodyStyleConflict(leftTokens, rightTokens)) {
    return 0.18;
  }

  const leftSet = new Set(leftTokens);
  const rightSet = new Set(rightTokens);
  const overlap = [...leftSet].filter((token) => rightSet.has(token));

  if (!overlap.length) {
    return 0;
  }

  const smaller = Math.min(leftSet.size, rightSet.size);
  const larger = Math.max(leftSet.size, rightSet.size);
  const subset = overlap.length === smaller;
  const hasDisplacementOverlap = overlap.some((token) => DECIMAL_TOKEN_PATTERN.test(token) || DECIMAL_WITH_SUFFIX_PATTERN.test(token));

  if (subset && overlap.length >= 2) {
    return 0.96;
  }

  if (subset && overlap.length >= 1 && hasDisplacementOverlap) {
    return 0.86;
  }

  return overlap.length / larger;
}

function similarity(left: string, right: string) {
  const cleanLeft = compact(left);
  const cleanRight = compact(right);

  if (!cleanLeft || !cleanRight) {
    return 0;
  }

  if (cleanLeft === cleanRight) {
    return 1;
  }

  if (cleanLeft.includes(cleanRight) || cleanRight.includes(cleanLeft)) {
    return Math.min(cleanLeft.length, cleanRight.length) / Math.max(cleanLeft.length, cleanRight.length);
  }

  const matrix = Array.from({ length: cleanLeft.length + 1 }, () => new Array<number>(cleanRight.length + 1).fill(0));

  for (let row = 0; row <= cleanLeft.length; row += 1) {
    matrix[row]![0] = row;
  }

  for (let column = 0; column <= cleanRight.length; column += 1) {
    matrix[0]![column] = column;
  }

  for (let row = 1; row <= cleanLeft.length; row += 1) {
    for (let column = 1; column <= cleanRight.length; column += 1) {
      const cost = cleanLeft[row - 1] === cleanRight[column - 1] ? 0 : 1;
      matrix[row]![column] = Math.min(
        matrix[row - 1]![column]! + 1,
        matrix[row]![column - 1]! + 1,
        matrix[row - 1]![column - 1]! + cost,
      );
    }
  }

  return 1 - matrix[cleanLeft.length]![cleanRight.length]! / Math.max(cleanLeft.length, cleanRight.length);
}

function buildSyntheticAliases(baseAliases: string[]) {
  const generated = new Set<string>();

  for (const alias of baseAliases) {
    const tokens = tokenizeVariant(alias);
    if (!tokens.length) {
      continue;
    }

    const splitTokens = tokens.flatMap((token) => {
      const split = splitVariantToken(token);
      return split ? [split.displacement, split.suffix] : [token];
    });

    generated.add(normalizeSpacing(splitTokens.join(" ")));
    generated.add(normalizeSpacing(splitTokens.filter((token) => !ENGINE_TECH_TOKENS.has(token)).join(" ")));

    const displacement = splitTokens.find((token) => DECIMAL_TOKEN_PATTERN.test(token));
    const combined = tokens.find((token) => DECIMAL_WITH_SUFFIX_PATTERN.test(token));
    const hasAutomatic = tokens.some((token) => TRANSMISSION_TOKENS.has(token));
    const gradeTokens = splitTokens.filter(
      (token) =>
        token !== displacement &&
        !ENGINE_TECH_TOKENS.has(token) &&
        !TRANSMISSION_TOKENS.has(token) &&
        !isPlatformCodeToken(token),
    );

    if (!combined && displacement && gradeTokens.length) {
      generated.add(normalizeSpacing([`${displacement}${gradeTokens[0]}`.trim(), ...gradeTokens.slice(1)].join(" ")));

      if (hasAutomatic) {
        generated.add(normalizeSpacing([`${displacement}a`, ...gradeTokens].join(" ")));
      }
    }

    if (alias.includes("sunroof")) {
      generated.add(alias.replace(/sunroof/g, "moonroof"));
      generated.add(alias.replace(/sunroof/g, "s r"));
    }

    if (alias.includes("grancoupe")) {
      generated.add(alias.replace(/grancoupe/g, "gc"));
      generated.add(alias.replace(/grancoupe/g, "gran coupe"));
    }

    if (alias.includes("msport")) {
      generated.add(alias.replace(/msport/g, "m sport"));
      generated.add(alias.replace(/msport/g, "mspt"));
    }

    if (alias.includes("amgline")) {
      generated.add(alias.replace(/amgline/g, "amg line"));
    }

    if (alias.includes("gtline")) {
      generated.add(alias.replace(/gtline/g, "gt line"));
    }

    if (alias.includes("premiumplus")) {
      generated.add(alias.replace(/premiumplus/g, "premium plus"));
    }

    if (alias.includes("activetourer")) {
      generated.add(alias.replace(/activetourer/g, "active tourer"));
    }

    if (alias.includes("highwaystar")) {
      generated.add(alias.replace(/highwaystar/g, "highway star"));
    }

    if (alias.includes("hybrid")) {
      generated.add(alias.replace(/hybrid/g, "ehev"));
      generated.add(alias.replace(/hybrid/g, "e power"));
    }
  }

  return [...generated];
}

export function buildVariantAliases(value: string, extraAliases: string[] = []) {
  const baseAliases = uniqueStrings([value, ...extraAliases].map((alias) => normalizeVariantText(alias)));
  const synthetic = buildSyntheticAliases(baseAliases);
  const reduced = uniqueStrings(
    [...baseAliases, ...synthetic].map((alias) =>
      normalizeSpacing(
        tokenizeVariant(alias)
          .filter((token) => !isPlatformCodeToken(token))
          .join(" "),
      ),
    ),
  );

  return uniqueStrings([...baseAliases, ...synthetic, ...reduced]);
}

export function variantMatchScore(left: string, right: string, leftAliases: string[] = [], rightAliases: string[] = []) {
  if (!left.trim() || !right.trim()) {
    return 0;
  }

  const leftCandidates = buildVariantAliases(left, leftAliases);
  const rightCandidates = buildVariantAliases(right, rightAliases);
  let best = 0;

  for (const leftCandidate of leftCandidates) {
    for (const rightCandidate of rightCandidates) {
      const leftCompact = compact(leftCandidate);
      const rightCompact = compact(rightCandidate);

      if (!leftCompact || !rightCompact) {
        continue;
      }

      if (leftCompact === rightCompact) {
        best = Math.max(best, 1);
        continue;
      }

      if (leftCompact.includes(rightCompact) || rightCompact.includes(leftCompact)) {
        best = Math.max(best, Math.min(leftCompact.length, rightCompact.length) / Math.max(leftCompact.length, rightCompact.length));
      }

      best = Math.max(best, similarity(leftCandidate, rightCandidate));
    }
  }

  return Math.max(best, coreCoverageScore(toCoreTokens(left), toCoreTokens(right)));
}

export function variantsMatch(left: string, right: string, leftAliases: string[] = [], rightAliases: string[] = []) {
  return variantMatchScore(left, right, leftAliases, rightAliases) >= 0.74;
}

export function findBestVariantMatch(rawVariant: string, variants: string[], aliasLookup: VariantAliasLookup = {}) {
  const matches = variants.map<VariantMatchResult>((variant) => {
    const aliases = aliasLookup[variant] ?? [];
    const score = variantMatchScore(rawVariant, variant, [], aliases);

    return {
      alias: aliases[0] ?? variant,
      score,
      variant,
    };
  });

  matches.sort((left, right) => right.score - left.score || left.variant.localeCompare(right.variant));
  return matches[0] ?? null;
}

export function extractVariantSearchHints(value: string) {
  const aliases = buildVariantAliases(value);
  const tokenSet = new Set<string>();

  for (const alias of aliases) {
    for (const token of toCoreTokens(alias)) {
      if (DECIMAL_TOKEN_PATTERN.test(token) || DECIMAL_WITH_SUFFIX_PATTERN.test(token) || HINT_TOKENS.has(token)) {
        tokenSet.add(token);
      }
    }
  }

  return [...tokenSet].map((token) => {
    if (token === "grancoupe") {
      return "gran coupe";
    }

    if (token === "msport") {
      return "m sport";
    }

    if (token === "amgline") {
      return "amg line";
    }

    if (token === "gtline") {
      return "gt line";
    }

    if (token === "premiumplus") {
      return "premium plus";
    }

    return token;
  });
}

export function isLikelyMeaningfulVariant(value: string) {
  return toCoreTokens(value).some(
    (token) => DECIMAL_TOKEN_PATTERN.test(token) || DECIMAL_WITH_SUFFIX_PATTERN.test(token) || SIMPLE_TRIM_TOKENS.has(token) || HINT_TOKENS.has(token),
  );
}
