export type SellerType = "all" | "dealer" | "private";

export type ListingTag = "organic" | "spotlight" | "star" | "premium";

export type ConfidenceLevel = "High" | "Medium" | "Low" | "Insufficient data";

export type PricingQuery = {
  make: string;
  model: string;
  year: number | "";
  variant: string;
  sellerType: SellerType;
  maxMileageKm: number;
  maxOwners: number;
  includeNearExpiry: boolean;
};

export type QueryPreset = {
  id: string;
  label: string;
  note: string;
  query: PricingQuery;
};

export type Listing = {
  id: string;
  make: string;
  model: string;
  year: number;
  variant: string;
  sellerType: Exclude<SellerType, "all">;
  tag: ListingTag;
  askingPrice: number;
  mileageKm: number | null;
  owners: number | null;
  coeMonthsRemaining: number | null;
  parfValue: number | null;
  daysLive: number;
  dealerName: string;
  listedAt: string;
  displayDepreciation?: number | null;
  listingUrl?: string;
};

export type HistoricalDeal = {
  id: string;
  make: string;
  model: string;
  year: number;
  variant: string;
  purchasePrice: number;
  soldPrice: number;
  grossMargin: number;
  holdingDays: number;
  mileageKm: number;
  owners: number;
  purchasedAt: string;
};

export type TrendSeries = {
  sevenDay: number[];
  thirtyDay: number[];
};

export type WatchlistSeed = {
  id: string;
  label: string;
  make: string;
  model: string;
  savedQuery?: PricingQuery;
  targetDepreciation: number;
  lastAlert: string;
  velocity: "Fast" | "Balanced" | "Slow";
};

export type ArchitectureNote = {
  title: string;
  cost: string;
  detail: string;
};

export type ComparableListing = Listing & {
  annualDepreciation: number;
  priceDeviationPct: number;
  exclusionReason: string | null;
};

export type PricingSource = {
  id: "mock" | "apify_actor" | "apify_task" | "sgcarmart_scraper";
  label: string;
  isLive: boolean;
  rawListingCount: number;
  detail: string;
  warning: string | null;
};

export type Recommendation = {
  low: number;
  high: number;
  confidence: ConfidenceLevel;
  summary: string;
  flags: string[];
  medianAskingPrice: number;
  medianDepreciation: number;
  spreadPct: number;
  cleanComparableCount: number;
  anomaly: string | null;
};

export type MarketSignals = {
  velocity: "Fast" | "Balanced" | "Slow";
  averageDaysLive: number;
  coeFlag: string;
  trend7dPct: number;
  trend30dPct: number;
  sevenDaySeries: number[];
  thirtyDaySeries: number[];
};

export type HistoricalSummary = {
  units: number;
  medianPurchasePrice: number;
  averageMargin: number;
  averageHoldingDays: number;
  strongestSpec: string;
};

export type VariantBreakdown = {
  variant: string;
  count: number;
  medianDepreciation: number;
};

export type PricingSnapshot = {
  query: PricingQuery;
  matchedDataset: string;
  asOf: string;
  source: PricingSource;
  recommendation: Recommendation;
  comparables: {
    core: ComparableListing[];
    excluded: ComparableListing[];
  };
  signals: MarketSignals;
  historical: HistoricalSummary;
  variants: VariantBreakdown[];
  notes: string[];
};

export type MarketOverview = {
  dailyVolume: number;
  modelsTracked: number;
  historicalDeals: number;
  averageMargin: number;
  watchlistModels: number;
};

export type DashboardBootstrap = {
  initialSnapshot: PricingSnapshot;
  presets: QueryPreset[];
  watchlistSeeds: WatchlistSeed[];
  architectureNotes: ArchitectureNote[];
  overview: MarketOverview;
  livePricingConfigured: boolean;
};
