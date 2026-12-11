import { NextResponse } from "next/server";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { getPublicAnalyticsData } from "@/lib/analytics-service";
import { withUserTransaction } from "@/lib/db/client";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const url = new URL(request.url);
  const rawDays = url.searchParams.get("days");

  let days = 90;
  if (rawDays !== null) {
    const parsed = Number(rawDays);
    if (!Number.isInteger(parsed) || parsed < 7 || parsed > 365) {
      return NextResponse.json(
        { error: "days query parameter must be an integer between 7 and 365." },
        { status: 400 }
      );
    }
    days = parsed;
  }

  try {
    const data = await withUserTransaction((tx) => getPublicAnalyticsData(tx, days));
    return NextResponse.json(data, { status: 200 });
  } catch (error) {
    console.error("[db] failed to load public data", error);
    return NextResponse.json({ error: "Failed to load analytics data." }, { status: 500 });
  }
}
