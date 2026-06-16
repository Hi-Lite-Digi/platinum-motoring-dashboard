import { NextResponse } from "next/server";

import { PricingInputError } from "@/lib/pricing-input";
import { getLiveAwarePricingSnapshot } from "@/lib/pricing-service";
import type { PricingQuery } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Partial<PricingQuery>;
    return NextResponse.json(await getLiveAwarePricingSnapshot(body));
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : "Failed to retrieve pricing data.";
    const message =
      error instanceof PricingInputError
        ? rawMessage
        : /apify|sgcarmart|live market refresh/i.test(rawMessage)
          ? "Live market refresh is temporarily unavailable. Please try again in a minute."
          : "Failed to retrieve pricing data.";
    const status = error instanceof PricingInputError ? error.status : 503;
    return NextResponse.json({ error: message }, { status });
  }
}
