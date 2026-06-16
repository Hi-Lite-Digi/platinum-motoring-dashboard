import { MAKE_ALIASES, MODEL_ALIASES } from "./vehicle-aliases";
import { VEHICLE_CATALOG } from "./vehicle-catalog";
import { findBestVariantMatch, isLikelyMeaningfulVariant } from "./variant-normalization";

export type ParsedVehicleDocumentType = "onemotoring_rebate" | "onemotoring_vehicle" | "lta_registration" | "unknown";

export type ParsedVehicleDocument = {
  confidence: "High" | "Medium" | "Low";
  confidenceScore: number;
  docType: ParsedVehicleDocumentType;
  make: string;
  manufacturingYear: number | null;
  model: string;
  originalRegistrationDate: string | null;
  rawText: string;
  registrationDate: string | null;
  summary: string;
  variant: string;
  vehicleNumber: string | null;
  year: number | "";
};

export type VehicleDocumentSupport = {
  hasKnownFieldLabels: boolean;
  hasOfficialMarker: boolean;
  isSupported: boolean;
  reason: string | null;
  supportedFieldCount: number;
};

type ParsedFieldKey =
  | "firstRegistrationDate"
  | "intendedDeregistrationDate"
  | "makeModel"
  | "manufacturingYear"
  | "originalRegistrationDate"
  | "registrationDate"
  | "vehicleMake"
  | "vehicleModel"
  | "vehicleNumber"
  | "yearOfManufacture";

type FieldMatch = {
  key: ParsedFieldKey;
  score: number;
};

const FIELD_LABELS: Record<ParsedFieldKey, string[]> = {
  firstRegistrationDate: ["first registration date"],
  intendedDeregistrationDate: ["intended deregistration date"],
  makeModel: ["make model", "make/model", "make / model"],
  manufacturingYear: ["manufacturing year"],
  originalRegistrationDate: ["original registration date"],
  registrationDate: ["registration date"],
  vehicleMake: ["vehicle make"],
  vehicleModel: ["vehicle model"],
  vehicleNumber: ["vehicle no", "vehicle number"],
  yearOfManufacture: ["year of manufacture"],
};

const MULTILINE_FIELDS = new Set<ParsedFieldKey>(["makeModel", "vehicleModel"]);
const DOCUMENT_NOISE_PHRASES = [
  "back to onemotoring",
  "coe rebate for registered vehicle",
  "enquire parf coe rebate for registered vehicle",
  "message",
  "owner details",
  "parf coe rebate enquiry",
  "parf rebate details",
  "registered vehicle",
  "registration details",
  "vehicle details",
  "vehicle owner particulars",
  "vehicle registration detail",
];

const VARIANT_ALIASES: Record<string, Record<string, Record<string, string[]>>> = {
  BMW: {
    "216i": {
      "Gran Coupe": ["gc", "gran coupe"],
      "Gran Coupe M Sport": ["gc mspt", "gc m sport", "gran coupe m sport", "mspt", "m sport"],
      "Active Tourer": ["active tourer", "activetourer"],
    },
    "225xe": {
      "Active Tourer": ["active tourer", "activetourer"],
      "M Sport": ["m sport", "msport", "m-sport"],
    },
    "320i": {
      Sport: ["sport"],
      "M Sport": ["m sport", "msport", "m-sport"],
    },
    "420i": {
      Coupe: ["coupe"],
      "Gran Coupe": ["gc", "gran coupe"],
    },
    "520i": {
      Luxury: ["luxury"],
      "M Sport": ["m sport", "msport", "m-sport"],
      "AT D/AB 2WD 4DR HID NAV": ["at d/ab 2wd 4dr hid nav", "at d ab 2wd 4dr hid nav", "d/ab 2wd 4dr hid nav"],
    },
    "530i": {
      Luxury: ["luxury"],
      "M Sport": ["m sport", "msport", "m-sport"],
    },
    X3: {
      "xDrive20i": ["xdrive20i", "x drive 20i"],
      "xDrive30i": ["xdrive30i", "x drive 30i"],
    },
  },
  Honda: {
    Civic: {
      "1.5 VTEC Turbo": ["1.5 vtec turbo", "vtec turbo"],
    },
    "CR-V": {
      "1.5A": ["1.5a"],
      "2.0A": ["2.0a"],
    },
    Odyssey: {
      Absolute: ["absolute"],
    },
    Stepwgn: {
      Spada: ["spada"],
      "1.5A": ["1.5a"],
    },
    Vezel: {
      "1.5X CVT": ["1.5x cvt"],
      "1.5A G": ["1.5a g", "g"],
      "e:HEV X": ["e hev x", "e:hev x", "hybrid x"],
    },
  },
  Hyundai: {
    Avante: {
      "1.6A": ["1.6", "1.6a", "16a"],
      "1.6A S": [
        "1.6a s",
        "1.6 s",
        "cn7 1.6 dohc cvt s",
        "cn7 avante 1.6 dohc cvt s",
        "1.6 dohc cvt s",
        "dohc cvt s",
      ],
      "1.6A Elite": [
        "1.6a elite",
        "cn7 1.6 dohc cvt elite",
        "cn7 avante 1.6 dohc cvt elite",
        "1.6 dohc cvt elite",
      ],
      "1.6A Elite Sunroof": ["1.6a elite sunroof", "elite sunroof"],
    },
    Elantra: {
      "1.6A Elite": ["1.6 elite", "1.6a elite"],
      "1.6A Elite Sunroof": ["1.6 elite sunroof", "1.6a elite sunroof", "elite sunroof"],
    },
    Ioniq: {
      Hybrid: ["hybrid"],
      Electric: ["electric", "ev"],
    },
    i30: {
      "PDE 1.4 T-GDi DCT": ["pde 1.4 t gdi dct", "poe 14 t gdidct", "poe 1.4 t-gdi dct", "pde14tgdidct"],
    },
    Kona: {
      Electric: ["electric", "ev"],
      Hybrid: ["hybrid"],
    },
    Tucson: {
      "1.6A T-GDi": ["1.6a t gdi", "1.6 t-gdi", "1.6 turbo"],
      "1.6 Turbo Hybrid": ["1.6 turbo hybrid", "hybrid"],
    },
  },
  Lexus: {
    ES300h: {
      Luxury: ["luxury"],
      Executive: ["executive"],
    },
    LM300h: {
      "7-Seater": ["7 seater", "7-seater"],
      "4-Seater": ["4 seater", "4-seater"],
    },
    NX300: {
      Luxury: ["luxury"],
      "F Sport": ["f sport", "fsport"],
    },
    RX350: {
      Luxury: ["luxury"],
      "F Sport": ["f sport", "fsport"],
    },
  },
  "Mercedes-Benz": {
    A180: {
      "AMG Line": ["amg line", "amgline", "a180 amg line", "a180 amgline"],
      Style: ["style", "a180 style"],
    },
    A200: {
      "AMG Line": ["amg line", "amgline", "a200 amg line", "a200 amgline"],
      Progressive: ["progressive", "a200 progressive"],
      Style: ["style", "a200 style"],
    },
    A250: {
      Sport: ["sport"],
      "AMG Line": ["amg line", "amgline"],
    },
    B180: {
      Style: ["style"],
      Progressive: ["progressive"],
    },
    B200: {
      Progressive: ["progressive"],
      "AMG Line": ["amg line", "amgline"],
    },
    C160: {
      Avantgarde: ["avantgarde"],
    },
    C180: {
      Avantgarde: ["avantgarde", "c180 avantgarde"],
      "AMG Line": ["amg line", "amgline", "c180 amg line", "c180 amgline"],
    },
    C200: {
      Avantgarde: ["avantgarde", "c200 avantgarde"],
      "AMG Line": ["amg line", "amgline", "c200 amg line", "c200 amgline"],
    },
    C250: {
      Avantgarde: ["avantgarde"],
      "AMG Line": ["amg line", "amgline"],
    },
    C300: {
      Avantgarde: ["avantgarde"],
      "AMG Line": ["amg line", "amgline"],
    },
    C43: {
      "AMG Saloon Auto": ["amg saloon auto", "saloon auto"],
    },
    CLA180: {
      Progressive: ["progressive"],
      "AMG Line": ["amg line", "amgline"],
      "Coupe AMG Line": ["coupe amg line", "cla180 coupe amg line"],
    },
    CLA200: {
      Progressive: ["progressive"],
      "AMG Line": ["amg line", "amgline"],
    },
    CLA250: {
      Sport: ["sport"],
      "AMG Line": ["amg line", "amgline"],
    },
    CLS350: {
      "AMG Line": ["amg line", "amgline"],
      Coupe: ["coupe"],
    },
    E180: {
      Avantgarde: ["avantgarde"],
      Exclusive: ["exclusive"],
    },
    E200: {
      Avantgarde: ["avantgarde", "e200 avantgarde"],
      Exclusive: ["exclusive", "e200 exclusive"],
    },
    E250: {
      Avantgarde: ["avantgarde", "e250 avantgarde"],
      Exclusive: ["exclusive", "e250 exclusive"],
    },
    E300: {
      "AMG Line": ["amg line", "amgline"],
      Exclusive: ["exclusive"],
    },
    E53: {
      "AMG 4MATIC": ["amg 4matic", "4matic"],
      "Coupe Mild Hybrid AMG 4MATIC Premium Plus": [
        "coupe mild hybrid amg 4matic premium plus",
        "premium plus",
        "mild hybrid amg 4matic premium plus",
      ],
    },
    GLA180: {
      Style: ["style"],
      "AMG Line": ["amg line", "amgline"],
    },
    GLA200: {
      Progressive: ["progressive"],
      "AMG Line": ["amg line", "amgline"],
    },
    GLA250: {
      Sport: ["sport"],
      "AMG Line": ["amg line", "amgline"],
    },
    GLB180: {
      Progressive: ["progressive"],
      "Mild Hybrid Progressive": ["mild hybrid progressive", "hybrid progressive"],
    },
    GLB200: {
      Progressive: ["progressive"],
      "AMG Line": ["amg line", "amgline"],
    },
    GLC200: {
      "AMG Line": ["amg line", "amgline"],
      "4MATIC": ["4matic", "4 matic"],
    },
    GLC250: {
      "AMG Line": ["amg line", "amgline"],
      "4MATIC": ["4matic", "4 matic"],
    },
    GLC300: {
      "Coupe 4MATIC": ["coupe 4matic", "coupe 4 matic"],
      "Coupe AMG Line": ["coupe amg line"],
      "SUV 4MATIC": ["suv 4matic", "suv 4 matic", "4matic suv"],
    },
    GLC350e: {
      "4MATIC": ["4matic", "4 matic"],
      "AMG Line": ["amg line", "amgline"],
    },
    GLC43: {
      "AMG 4MATIC": ["amg 4matic", "4matic"],
      "Coupe AMG 4MATIC": ["coupe amg 4matic", "coupe 4matic"],
      "Premium Plus": ["premium plus"],
    },
    GLE250d: {
      "4MATIC": ["4matic", "4 matic"],
      "AMG Line": ["amg line", "amgline"],
    },
    GLE400: {
      "4MATIC": ["4matic", "4 matic"],
      "AMG Line": ["amg line", "amgline"],
    },
    GLE450: {
      "AMG Line": ["amg line", "amgline"],
      "4MATIC": ["4matic", "4 matic"],
    },
    S450: {
      L: ["l", "long"],
      "AMG Line": ["amg line", "amgline"],
    },
    V250: {
      Avantgarde: ["avantgarde"],
      Exclusive: ["exclusive"],
    },
  },
  Nissan: {
    Elgrand: {
      "2.5 Highway Star": ["2.5 highway star", "highway star"],
      "3.5 Highway Star": ["3.5 highway star"],
    },
    "GT-R": {
      "3.8A": ["3.8", "38a"],
      "3.8A Black Edition": ["black edition"],
      "3.8A Premium Edition": ["premium edition"],
    },
    Note: {
      "e-Power": ["e power", "epower"],
    },
    Serena: {
      "2.0 Highway Star": ["2.0 highway star", "highway star"],
      "e-Power": ["e power", "epower"],
    },
    "X-Trail": {
      "2.0A": ["2.0a"],
      "2.5A": ["2.5a"],
    },
  },
  Porsche: {
    "911": {
      Carrera: ["carrera"],
      "Carrera S": ["carrera s"],
    },
    Cayenne: {
      "V6 Tiptronic": ["v6 tiptronic"],
      "E-Hybrid": ["e hybrid", "ehybrid", "hybrid"],
    },
    Macan: {
      "2.0": ["2.0"],
      S: ["s"],
    },
    Panamera: {
      "4 E-Hybrid": ["4 e hybrid", "4 ehybrid", "e hybrid"],
    },
  },
  Tesla: {
    "Model 3": {
      "Rear-Wheel Drive": ["rear wheel drive", "rwd"],
      "Long Range": ["long range"],
    },
    "Model Y": {
      "Rear-Wheel Drive": ["rear wheel drive", "rwd"],
      "Long Range": ["long range"],
    },
  },
  Toyota: {
    Alphard: {
      "2.5 SC": ["2.5 sc", "25 sc"],
      "2.5 S C Package": ["2.5 s c package", "s c package"],
      "2.5 SC Moonroof": ["2.5 sc moonroof", "sc moonroof", "moonroof"],
    },
    "Corolla Altis": {
      "1.6A": ["1.6a", "1.6"],
      "1.8 Hybrid": ["1.8 hybrid", "hybrid"],
    },
    "Corolla Cross": {
      "1.8A": ["1.8a", "1.8"],
      Hybrid: ["hybrid"],
    },
    Vellfire: {
      "2.5 Z G Edition": ["2.5 z g edition", "z g edition"],
      "2.5A": ["2.5a"],
    },
    "Yaris Cross": {
      "1.5A": ["1.5a", "1.5"],
      Hybrid: ["hybrid"],
    },
  },
  Volvo: {
    S60: {
      T4: ["t4"],
      B4: ["b4"],
    },
    XC40: {
      T4: ["t4"],
      B4: ["b4"],
    },
    XC60: {
      T5: ["t5"],
      B5: ["b5"],
    },
  },
};

function compact(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function levenshtein(left: string, right: string) {
  if (!left.length) {
    return right.length;
  }

  if (!right.length) {
    return left.length;
  }

  const matrix = Array.from({ length: left.length + 1 }, () => new Array<number>(right.length + 1).fill(0));

  for (let row = 0; row <= left.length; row += 1) {
    matrix[row]![0] = row;
  }

  for (let column = 0; column <= right.length; column += 1) {
    matrix[0]![column] = column;
  }

  for (let row = 1; row <= left.length; row += 1) {
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      matrix[row]![column] = Math.min(
        matrix[row - 1]![column]! + 1,
        matrix[row]![column - 1]! + 1,
        matrix[row - 1]![column - 1]! + cost,
      );
    }
  }

  return matrix[left.length]![right.length]!;
}

function similarity(left: string, right: string) {
  const cleanLeft = compact(left);
  const cleanRight = compact(right);

  if (!cleanLeft || !cleanRight) {
    return 0;
  }

  if (cleanLeft.includes(cleanRight) || cleanRight.includes(cleanLeft)) {
    return Math.min(cleanLeft.length, cleanRight.length) / Math.max(cleanLeft.length, cleanRight.length);
  }

  const distance = levenshtein(cleanLeft, cleanRight);
  return 1 - distance / Math.max(cleanLeft.length, cleanRight.length);
}

function sanitizeLine(value: string) {
  return value
    .replace(/[|]+/g, " ")
    .replace(/[§]/g, "s")
    .replace(/[“”‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function isDocumentBoilerplateValue(value: string) {
  const lowered = normalize(value);
  if (!lowered) {
    return false;
  }

  return DOCUMENT_NOISE_PHRASES.some((phrase) => lowered.includes(normalize(phrase)));
}

function isLikelyEmbeddedVehicleToken(token: string) {
  const cleaned = token.replace(/[^a-z0-9]/gi, "");
  return !/[/.]/.test(token) && cleaned.length >= 7 && cleaned.length <= 10 && /[a-z]/i.test(cleaned) && /\d/.test(cleaned);
}

function cleanVehicleDescriptor(value: string) {
  return sanitizeLine(value)
    .split(/\s+/)
    .filter((token) => !isLikelyEmbeddedVehicleToken(token))
    .join(" ")
    .replace(/\bAT D AB\b/gi, "AT D/AB")
    .replace(/\bD AB\b/gi, "D/AB")
    .replace(/[()[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isProbablyHeading(line: string) {
  if (!line) {
    return false;
  }

  if (line.includes(":")) {
    return false;
  }

  const lowered = normalize(line);
  return (
    lowered.includes("vehicle details") ||
    lowered.includes("registration details") ||
    lowered.includes("vehicle owner particulars") ||
    lowered.includes("intended parf rebate details") ||
    lowered.includes("intended coe rebate details") ||
    lowered.includes("owner s details") ||
    lowered.includes("vehicle specifications") ||
    lowered.includes("vehicle registration detail")
  );
}

function bestFieldMatch(value: string): FieldMatch | null {
  const leftSide = sanitizeLine(value.split(":")[0] ?? value);
  if (!leftSide) {
    return null;
  }

  let best: FieldMatch | null = null;

  for (const [key, labels] of Object.entries(FIELD_LABELS) as Array<[ParsedFieldKey, string[]]>) {
    for (const label of labels) {
      const score = similarity(leftSide, label);
      if (!best || score > best.score) {
        best = { key, score };
      }
    }
  }

  return best && best.score >= 0.58 ? best : null;
}

function extractLabeledFields(rawText: string) {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => sanitizeLine(line))
    .filter(Boolean);

  const fields = new Map<ParsedFieldKey, string>();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const match = bestFieldMatch(line);
    if (!match) {
      continue;
    }

    const colonIndex = line.indexOf(":");
    let value = "";
    if (colonIndex >= 0) {
      value = sanitizeLine(line.slice(colonIndex + 1));
    } else if (match.key === "makeModel" && line.includes("/")) {
      value = line;
    }
    let nextIndex = index + 1;

    while (nextIndex < lines.length) {
      const nextLine = lines[nextIndex]!;
      if (!nextLine || nextLine.includes(":") || isProbablyHeading(nextLine) || bestFieldMatch(nextLine)) {
        break;
      }

      if (!value || MULTILINE_FIELDS.has(match.key)) {
        value = value ? `${value} ${nextLine}` : nextLine;
        nextIndex += 1;
        continue;
      }

      break;
    }

    if (value) {
      fields.set(match.key, value);
    }
  }

  return fields;
}

function detectDocumentType(text: string): ParsedVehicleDocumentType {
  const lowered = normalize(text);

  if (lowered.includes("enquire parf coe rebate")) {
    return "onemotoring_rebate";
  }

  if (lowered.includes("onemotoring") || lowered.includes("motoring")) {
    return "onemotoring_vehicle";
  }

  if (lowered.includes("vehicle registration detail") || lowered.includes("land transport authority")) {
    return "lta_registration";
  }

  return "unknown";
}

function countSupportedFieldLabels(text: string) {
  return new Set(extractLabeledFields(text).keys()).size;
}

function extractVehicleNumber(text: string) {
  const match = text.toUpperCase().match(/\b[A-Z]{1,3}\d{1,4}[A-Z]{1,2}\b/);
  return match?.[0] ?? null;
}

function extractYear(value?: string | null) {
  if (!value) {
    return null;
  }

  const match = value.match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
}

function cleanDate(value?: string | null) {
  if (!value) {
    return null;
  }

  const match = value.match(/\b\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}\b/);
  return match?.[0] ?? null;
}

function extractDateAfterLabel(text: string, label: string) {
  const expression = new RegExp(`${label}[^\\n]*\\n?\\s*(\\d{1,2}\\s+[A-Za-z]{3,9}\\s+\\d{4})`, "i");
  const match = text.match(expression);
  return match?.[1] ?? null;
}

function humanizeVehicleText(value: string) {
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      if (/^[A-Z0-9./-]{1,5}$/.test(token) || /\d/.test(token)) {
        return token.toUpperCase();
      }

      return `${token[0]?.toUpperCase() ?? ""}${token.slice(1).toLowerCase()}`;
    })
    .join(" ");
}

function resolveMake(rawMake: string, fallbackText: string) {
  const haystacks = [rawMake, fallbackText].map((value) => sanitizeLine(value)).filter(Boolean);
  let bestMake = "";
  let bestScore = 0;

  for (const entry of VEHICLE_CATALOG) {
    const aliases = [entry.make, ...(MAKE_ALIASES[entry.make] ?? [])];
    for (const alias of aliases) {
      for (const haystack of haystacks) {
        const score = similarity(haystack, alias);
        if (score > bestScore) {
          bestScore = score;
          bestMake = entry.make;
        }
      }
    }
  }

  return bestScore >= 0.56 ? bestMake : rawMake.trim();
}

function resolveModel(make: string, rawModel: string, fullText: string) {
  const makeEntry = VEHICLE_CATALOG.find((entry) => entry.make === make);
  if (!makeEntry) {
    return { matchedAlias: null, model: cleanVehicleDescriptor(rawModel) };
  }

  const haystacks = [rawModel, fullText].map((value) => cleanVehicleDescriptor(value)).filter(Boolean);
  let bestModel = "";
  let bestAlias: string | null = null;
  let bestScore = 0;

  for (const entry of makeEntry.models) {
    const aliases = [entry.model, ...(MODEL_ALIASES[make]?.[entry.model] ?? [])];
    for (const alias of aliases) {
      if (!alias.trim()) {
        continue;
      }

      for (const haystack of haystacks) {
        const aliasCompact = compact(alias);
        const haystackCompact = compact(haystack);
        const score = haystackCompact.includes(aliasCompact) ? 1 + aliasCompact.length / 100 : similarity(haystack, alias);

        if (score > bestScore) {
          bestScore = score;
          bestModel = entry.model;
          bestAlias = alias;
        }
      }
    }
  }

  if (bestScore >= 0.52) {
    return { matchedAlias: bestAlias, model: bestModel };
  }

  return { matchedAlias: null, model: cleanVehicleDescriptor(rawModel) };
}

function removeAlias(value: string, alias: string | null) {
  if (!alias) {
    return value.trim();
  }

  const aliasTokens = normalize(alias).split(/\s+/).filter(Boolean);
  const words = value.trim().split(/\s+/);

  if (!aliasTokens.length || !words.length) {
    return value.trim();
  }

  const normalizedWords = words.map((word) => compact(word));
  const normalizedAlias = aliasTokens.map((word) => compact(word));

  for (let index = 0; index <= normalizedWords.length - normalizedAlias.length; index += 1) {
    const slice = normalizedWords.slice(index, index + normalizedAlias.length);
    const joinedSlice = slice.join("");
    const joinedAlias = normalizedAlias.join("");

    if (joinedSlice === joinedAlias || similarity(joinedSlice, joinedAlias) >= 0.72) {
      return words
        .filter((_, wordIndex) => wordIndex < index || wordIndex >= index + normalizedAlias.length)
        .join(" ")
        .trim();
    }
  }

  return value.trim();
}

function resolveVariant(make: string, model: string, rawModel: string, matchedAlias: string | null) {
  const cleanedRawModel = cleanVehicleDescriptor(rawModel);
  const compactRaw = compact(cleanedRawModel);
  const remainder = cleanVehicleDescriptor(removeAlias(cleanedRawModel, matchedAlias));
  const aliasVariantSeed = matchedAlias ? cleanVehicleDescriptor(removeAlias(matchedAlias, model)) : "";
  const compactModel = compact(model);
  const compactVariantSeed =
    compactRaw.startsWith(compactModel) && compactRaw.length > compactModel.length
      ? compactRaw.slice(compactModel.length)
      : "";

  if (make === "BMW" && model === "216i") {
    const isGranCoupe = compactRaw.includes("216gc") || compactRaw.includes("grancoupe") || compactRaw.includes("gc");
    const isMSport = compactRaw.includes("mspt") || compactRaw.includes("msport");

    if (isGranCoupe && isMSport) {
      return "Gran Coupe M Sport";
    }

    if (isGranCoupe) {
      return "Gran Coupe";
    }
  }

  const modelEntry = VEHICLE_CATALOG.find((entry) => entry.make === make)?.models.find((entry) => entry.model === model);
  if (modelEntry) {
    const bestVariant = findBestVariantMatch(cleanedRawModel, modelEntry.variants, VARIANT_ALIASES[make]?.[model] ?? {});

    if (bestVariant && bestVariant.score >= 0.6) {
      const bestCompact = compact(bestVariant.variant);
      const strippedRemainder = compact(remainder) === compactRaw ? "" : remainder;
      const descriptorSource = strippedRemainder || aliasVariantSeed || compactVariantSeed;
      const remainderCompact = compact(descriptorSource);
      const hasExtraDescriptor =
        remainderCompact.length > bestCompact.length + 2 &&
        (remainderCompact.includes(bestCompact) || bestCompact.includes(remainderCompact));

      if (hasExtraDescriptor && descriptorSource) {
        return humanizeVehicleText(descriptorSource);
      }

      return bestVariant.variant;
    }

    for (const seed of [aliasVariantSeed, compactVariantSeed, remainder]) {
      if (!seed) {
        continue;
      }

      const aliasVariant = findBestVariantMatch(seed, modelEntry.variants, VARIANT_ALIASES[make]?.[model] ?? {});
      if (aliasVariant && aliasVariant.score >= 0.5) {
        return aliasVariant.variant;
      }
    }
  }

  const fallbackVariant = remainder || aliasVariantSeed || compactVariantSeed;
  return fallbackVariant && isLikelyMeaningfulVariant(fallbackVariant) ? humanizeVehicleText(fallbackVariant) : "";
}

function extractCombinedMakeModel(lines: string[], fields: Map<ParsedFieldKey, string>, vehicleNumber: string | null) {
  const explicit = fields.get("makeModel");
  if (
    explicit &&
    !compact(explicit).includes("vehicleno") &&
    !compact(explicit).includes("vehiclescheme") &&
    !compact(explicit).startsWith("2wd") &&
    !compact(explicit).startsWith("4wd") &&
    !compact(explicit).startsWith("awd")
  ) {
    return explicit;
  }

  const candidates = lines
    .map((line, index) => {
      if (!line.includes("/")) {
        return null;
      }

       const compactLine = compact(line);
      if (compactLine.includes("makemodel") || compactLine.includes("vehicleno") || compactLine.includes("vehiclescheme")) {
        return null;
      }

      let value = line;
      const nextLine = lines[index + 1] ?? "";
      if (nextLine && !nextLine.includes(":")) {
        const tail = vehicleNumber ? nextLine.replace(vehicleNumber, " ") : nextLine;
        const cleanedTail = cleanVehicleDescriptor(tail);
        if (cleanedTail && !extractVehicleNumber(cleanedTail)) {
          value = `${value} ${cleanedTail}`;
        }
      }

      return sanitizeLine(value);
    })
    .filter((value): value is string => Boolean(value));

  return candidates[0] ?? "";
}

function buildSummary(docType: ParsedVehicleDocumentType, make: string, model: string, variant: string, year: number | "") {
  const docLabel =
    docType === "lta_registration"
      ? "LTA registration detail"
      : docType === "onemotoring_rebate"
        ? "OneMotoring rebate page"
        : docType === "onemotoring_vehicle"
          ? "OneMotoring vehicle page"
          : "vehicle document";

  const normalizedModel = normalize(model);
  const normalizedVariant = normalize(variant);
  const dedupedVariant =
    normalizedModel && normalizedVariant && (normalizedModel.includes(normalizedVariant) || normalizedVariant.includes(normalizedModel))
      ? ""
      : variant;
  const vehicleLabel = [make, model, dedupedVariant].filter(Boolean).join(" ").trim() || "vehicle";
  return `Detected ${vehicleLabel}${year !== "" ? `, ${year}` : ""} from the ${docLabel}.`;
}

export function assessVehicleDocumentSupport(rawText: string, document: Pick<ParsedVehicleDocument, "docType" | "make" | "model" | "year">): VehicleDocumentSupport {
  const supportedFieldCount = countSupportedFieldLabels(rawText);
  const hasKnownFieldLabels = supportedFieldCount >= 2;
  const hasOfficialMarker = document.docType !== "unknown";
  const hasVehicleShape = Boolean(document.make.trim()) && Boolean(document.model.trim());
  const hasYear = document.year !== "";
  const isSupported = hasVehicleShape && hasYear && (hasOfficialMarker || hasKnownFieldLabels);

  return {
    hasKnownFieldLabels,
    hasOfficialMarker,
    isSupported,
    reason: isSupported ? null : "Use a OneMotoring or LTA document screenshot. Marketplace screenshots can look similar but do not carry the right source fields.",
    supportedFieldCount,
  };
}

export function parseVehicleDocumentText(rawText: string): ParsedVehicleDocument {
  const text = rawText.replace(/\r/g, "");
  const lines = text
    .split("\n")
    .map((line) => sanitizeLine(line))
    .filter(Boolean);
  const fields = extractLabeledFields(text);
  const docType = detectDocumentType(text);
  const vehicleNumber = extractVehicleNumber(fields.get("vehicleNumber") ?? text);
  const combinedMakeModel = extractCombinedMakeModel(lines, fields, vehicleNumber);

  let rawMake = fields.get("vehicleMake") ?? "";
  let rawModel = fields.get("vehicleModel") ?? "";
  let cleanedCombinedMakeModel = cleanVehicleDescriptor(combinedMakeModel);

  if (isDocumentBoilerplateValue(rawMake)) {
    rawMake = "";
  }

  if (isDocumentBoilerplateValue(rawModel)) {
    rawModel = "";
  }

  if (isDocumentBoilerplateValue(cleanedCombinedMakeModel)) {
    cleanedCombinedMakeModel = "";
  }

  if (docType === "lta_registration" && cleanedCombinedMakeModel.includes("/")) {
    const [combinedMake, ...rest] = cleanedCombinedMakeModel.split("/");
    rawMake = sanitizeLine((combinedMake ?? "").replace(/vehicle\s*no\.?/gi, "").replace(/vehicle\s*scheme/gi, ""));
    rawModel = sanitizeLine(rest.join(" "));
  } else if ((!rawMake || !rawModel) && cleanedCombinedMakeModel.includes("/")) {
    const [combinedMake, ...rest] = cleanedCombinedMakeModel.split("/");
    rawMake = rawMake || sanitizeLine((combinedMake ?? "").replace(/vehicle\s*no\.?/gi, "").replace(/vehicle\s*scheme/gi, ""));
    rawModel = rawModel || sanitizeLine(rest.join(" "));
  }

  const make = resolveMake(rawMake, cleanedCombinedMakeModel || text);
  const { matchedAlias, model } = resolveModel(make, rawModel || cleanedCombinedMakeModel, cleanedCombinedMakeModel || text);
  const variant = resolveVariant(make, model, rawModel || cleanedCombinedMakeModel, matchedAlias);
  const manufacturingYear = extractYear(fields.get("manufacturingYear") ?? fields.get("yearOfManufacture"));
  const originalRegistrationDate =
    cleanDate(fields.get("originalRegistrationDate") ?? fields.get("firstRegistrationDate")) ??
    extractDateAfterLabel(text, "Original Registration");
  const registrationDate = cleanDate(fields.get("registrationDate"));
  const year =
    extractYear(originalRegistrationDate) ??
    extractYear(registrationDate) ??
    manufacturingYear ??
    (docType === "lta_registration" ? extractYear(text) : null) ??
    "";

  let confidenceScore = 0;
  confidenceScore += make ? 0.28 : 0;
  confidenceScore += model ? 0.28 : 0;
  confidenceScore += year !== "" ? 0.22 : 0;
  confidenceScore += variant ? 0.12 : 0;
  confidenceScore += vehicleNumber ? 0.1 : 0;

  const confidence = confidenceScore >= 0.82 ? "High" : confidenceScore >= 0.6 ? "Medium" : "Low";

  return {
    confidence,
    confidenceScore,
    docType,
    make,
    manufacturingYear,
    model,
    originalRegistrationDate,
    rawText: text,
    registrationDate,
    summary: buildSummary(docType, make, model, variant, year),
    variant,
    vehicleNumber,
    year,
  };
}
