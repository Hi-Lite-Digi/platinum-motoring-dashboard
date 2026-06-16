import { NextResponse } from "next/server";

import { isLivePricingConfigured } from "@/lib/pricing-service";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    service: "platinum-motoring-dashboard",
    asOf: new Date().toISOString(),
    livePricingConfigured: isLivePricingConfigured(),
  });
}
