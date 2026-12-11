import { NextResponse } from "next/server";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { chunk, type Tx } from "@/lib/db/client";
import { withDb } from "@/lib/db/http";
import { getAppSettings } from "@/lib/study-service";
import { getUnivPeriod } from "@/lib/time";

const PAGE_SIZE = 500;

/**
 * Re-evaluates `univ_period` for every historical session against the current
 * `study_settings.univ_periods`, so analytics reflect timetable edits retroactively.
 * Runs in one transaction: either every changed session is updated or none is.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  return withDb(async (tx) => {
    const { univ_periods: periods } = await getAppSettings(tx);

    let evaluatedCount = 0;
    // next univ_period -> ids of sessions that must change to it
    const changes = new Map<string | null, string[]>();
    let lastId: string | null = null;

    while (true) {
      const rows = (await tx`
        select id, started_at, univ_period
        from study_sessions
        ${lastId !== null ? tx`where id > ${lastId}` : tx``}
        order by id asc
        limit ${PAGE_SIZE}
      `) as unknown as Array<{ id: string; started_at: string; univ_period: string | null }>;
      if (rows.length === 0) break;

      for (const row of rows) {
        evaluatedCount += 1;
        const nextPeriod = getUnivPeriod(new Date(row.started_at), periods);
        if (row.univ_period !== nextPeriod) {
          const ids = changes.get(nextPeriod) ?? [];
          ids.push(row.id);
          changes.set(nextPeriod, ids);
        }
      }

      lastId = rows[rows.length - 1].id;
      if (rows.length < PAGE_SIZE) break;
    }

    const updatedCount = await applyGroupedUpdates(tx, changes);
    return NextResponse.json(
      {
        evaluated_count: evaluatedCount,
        updated_count: updatedCount,
        failed_count: 0,
        failed_session_ids: [],
      },
      { status: 200 }
    );
  });
}

async function applyGroupedUpdates(tx: Tx, changes: Map<string | null, string[]>): Promise<number> {
  let updated = 0;
  for (const [period, ids] of changes) {
    for (const part of chunk(ids)) {
      const result = await tx`
        update study_sessions set univ_period = ${period}
        where id in ${tx(part)}
      `;
      updated += result.count;
    }
  }
  return updated;
}
