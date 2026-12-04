import { NextResponse } from "next/server";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { getUnivPeriod } from "@/lib/time";
import type { UnivPeriod } from "@/lib/types";

/**
 * Re-evaluates `univ_period` for every historical session against the current
 * `app_settings.univ_periods`, so analytics reflect timetable edits retroactively.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const supabase = getSupabaseAdmin();

  // Load settings directly (not via getAppSettings) so a read failure aborts
  // instead of silently re-classifying everything with the default timetable.
  const { data: settings, error: settingsError } = await supabase
    .from("app_settings")
    .select("univ_periods")
    .eq("id", 1)
    .maybeSingle();
  if (settingsError || !settings) {
    return NextResponse.json({ error: "Failed to load settings." }, { status: 500 });
  }
  const periods = (settings.univ_periods ?? []) as UnivPeriod[];

  const PAGE_SIZE = 500;
  let lastId: string | null = null;
  let evaluatedCount = 0;
  let updatedCount = 0;
  const failedSessionIds: string[] = [];

  while (true) {
    let sessionsQuery = supabase
      .from("study_sessions")
      .select("id, started_at, univ_period")
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    if (lastId !== null) {
      sessionsQuery = sessionsQuery.gt("id", lastId);
    }

    const { data: batch, error: sessionsError } = await sessionsQuery;
    if (sessionsError) {
      return NextResponse.json(
        {
          error: "Failed to load sessions for reapply.",
          evaluated_count: evaluatedCount,
          updated_count: updatedCount,
          failed_count: failedSessionIds.length,
          failed_session_ids: failedSessionIds,
        },
        { status: 500 }
      );
    }

    const rows = (batch ?? []) as Array<{
      id: string;
      started_at: string;
      univ_period: string | null;
    }>;
    if (rows.length === 0) {
      break;
    }

    for (const row of rows) {
      evaluatedCount += 1;
      const nextPeriod = getUnivPeriod(new Date(row.started_at), periods);
      if (row.univ_period !== nextPeriod) {
        const { error: updateError } = await supabase
          .from("study_sessions")
          .update({ univ_period: nextPeriod })
          .eq("id", row.id);
        if (updateError) {
          failedSessionIds.push(row.id);
        } else {
          updatedCount += 1;
        }
      }
    }

    lastId = rows[rows.length - 1].id;
    if (rows.length < PAGE_SIZE) {
      break;
    }
  }

  const failedCount = failedSessionIds.length;
  return NextResponse.json(
    {
      evaluated_count: evaluatedCount,
      updated_count: updatedCount,
      failed_count: failedCount,
      failed_session_ids: failedSessionIds,
    },
    { status: failedCount > 0 ? 500 : 200 }
  );
}
