export type SellerType = "all" | "dealer" | "private";

export type ListingTag = "organic" | "spotlight" | "star" | "premium";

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

export type PricingSource = {
  id: "mock" | "apify_actor" | "apify_task" | "sgcarmart_scraper";
  label: string;
  isLive: boolean;
  rawListingCount: number;
  detail: string;
  warning: string | null;
};
