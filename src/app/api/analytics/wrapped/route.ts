import { NextResponse } from "next/server";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { getJstParts } from "@/lib/time";
import { getWrappedData } from "@/lib/wrapped-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const url = new URL(request.url);
  const rawYear = url.searchParams.get("year");

  let year = getJstParts(new Date()).year;
  if (rawYear !== null) {
    const parsed = Number(rawYear);
    if (!Number.isInteger(parsed) || parsed < 2020 || parsed > 2100) {
      return NextResponse.json(
        { error: "year query parameter must be an integer between 2020 and 2100." },
        { status: 400 }
      );
    }
    year = parsed;
  }

  try {
    const supabase = getSupabaseAdmin();
    const data = await getWrappedData(supabase, year);
    return NextResponse.json(data, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Failed to load wrapped data." }, { status: 500 });
  }
}
