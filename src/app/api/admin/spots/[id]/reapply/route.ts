import { NextResponse } from "next/server";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { findMatchingSpot } from "@/lib/geo";
import { chunk, isUuid } from "@/lib/db/client";
import { SPOT_COLUMNS } from "@/lib/db/columns";
import { withDb } from "@/lib/db/http";
import type { SpotRow } from "@/lib/types";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const PAGE_SIZE = 500;

/**
 * Re-evaluates registered spots (using nested smallest-radius priority) against
 * historical sessions with recorded coordinates.
 * Defaults to unregistered sessions (`spot_id IS NULL`); pass `{ "include_all": true }`
 * to re-evaluate all sessions with coordinates.
 * Runs in one transaction: either every changed session is updated or none is.
 */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;
  let includeAll = false;
  const rawText = await request.text();
  if (rawText.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
      }
      const rawIncludeAll = (parsed as Record<string, unknown>).include_all;
      if (rawIncludeAll !== undefined && typeof rawIncludeAll !== "boolean") {
        return NextResponse.json({ error: "include_all must be a boolean." }, { status: 400 });
      }
      includeAll = rawIncludeAll ?? false;
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }
  }

  if (!isUuid(id)) {
    return NextResponse.json({ error: "Spot not found." }, { status: 404 });
  }

  return withDb(async (tx) => {
    const spots = (await tx`
      select ${tx.unsafe(SPOT_COLUMNS)} from study_spots
    `) as unknown as SpotRow[];
    if (!spots.some((s) => s.id === id)) {
      return NextResponse.json({ error: "Spot not found." }, { status: 404 });
    }

    let evaluatedCount = 0;
    // "spot_id|label" -> ids of sessions that must change to that spot
    const changes = new Map<string, { spotId: string | null; label: string; ids: string[] }>();
    let lastId: string | null = null;

    while (true) {
      const rows = (await tx`
        select id, spot_id, location_label, latitude, longitude, wifi_ssid
        from study_sessions
        where ((latitude is not null and longitude is not null) or wifi_ssid is not null)
          ${includeAll ? tx`` : tx`and spot_id is null`}
          ${lastId !== null ? tx`and id > ${lastId}` : tx``}
        order by id asc
        limit ${PAGE_SIZE}
      `) as unknown as Array<{
        id: string;
        spot_id: string | null;
        location_label: string;
        latitude: number | null;
        longitude: number | null;
        wifi_ssid: string | null;
      }>;
      if (rows.length === 0) break;

      for (const row of rows) {
        evaluatedCount += 1;
        const match = findMatchingSpot(row.latitude, row.longitude, spots, row.wifi_ssid);
        const nextSpotId = match?.spot.id ?? null;
        const nextLabel = match?.spot.name ?? "Other";
        if (row.spot_id !== nextSpotId || row.location_label !== nextLabel) {
          const key = `${nextSpotId ?? ""}|${nextLabel}`;
          const group = changes.get(key) ?? { spotId: nextSpotId, label: nextLabel, ids: [] };
          group.ids.push(row.id);
          changes.set(key, group);
        }
      }

      lastId = rows[rows.length - 1].id;
      if (rows.length < PAGE_SIZE) break;
    }

    let updatedCount = 0;
    for (const { spotId, label, ids } of changes.values()) {
      for (const part of chunk(ids)) {
        const result = await tx`
          update study_sessions
          set spot_id = ${spotId}, location_label = ${label}
          where id in ${tx(part)}
        `;
        updatedCount += result.count;
      }
    }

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
