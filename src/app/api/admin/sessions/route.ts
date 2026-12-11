import { NextResponse } from "next/server";
import { parseJsonObject } from "@/lib/admin-validation";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { isUuid } from "@/lib/db/client";
import { SESSION_COLUMNS } from "@/lib/db/columns";
import { withDb } from "@/lib/db/http";
import { getAppSettings, parseOccurredAt, parseOptionalString } from "@/lib/study-service";
import { getDayType, getLogicalDayBoundsUtc, getUnivPeriod } from "@/lib/time";
import {
  toAdminSessionDto,
  type CategoryRow,
  type StudySessionRow,
} from "@/lib/types";

function isValidCalendarYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() + 1 === m && date.getUTCDate() === d;
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const url = new URL(request.url);
  const needsReviewOnly = url.searchParams.get("needs_review") === "true";
  const unregisteredSpotOnly = url.searchParams.get("unregistered_spot") === "true";
  const categoryFilter = parseOptionalString(url.searchParams.get("category_id")) ?? null;
  const locationFilter = parseOptionalString(url.searchParams.get("location")) ?? null;
  const dateFilter = parseOptionalString(url.searchParams.get("date")) ?? null;
  if (dateFilter !== null && !isValidCalendarYmd(dateFilter)) {
    return NextResponse.json(
      { error: "date query parameter must be a valid YYYY-MM-DD calendar date." },
      { status: 400 }
    );
  }
  const rawLimit = Number(url.searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 50;
  const rawOffset = Number(url.searchParams.get("offset") ?? 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;

  if (categoryFilter !== null && !isUuid(categoryFilter)) {
    return NextResponse.json({ sessions: [], has_more: false }, { status: 200 });
  }

  return withDb(async (tx) => {
    let dateRange: { startIso: string; endIso: string } | null = null;
    if (dateFilter) {
      // "date" is a logical date: the day starts at study_settings.day_boundary_hour (JST)
      const settings = await getAppSettings(tx);
      dateRange = getLogicalDayBoundsUtc(dateFilter, settings.day_boundary_hour);
    }

    // Fetch one extra row to know whether another page exists.
    const sessions = (await tx`
      select ${tx.unsafe(SESSION_COLUMNS)}
      from study_sessions
      where true
        ${needsReviewOnly ? tx`and needs_review = true` : tx``}
        ${categoryFilter ? tx`and category_id = ${categoryFilter}` : tx``}
        ${locationFilter ? tx`and location_label = ${locationFilter}` : tx``}
        ${
          dateRange
            ? tx`and started_at >= ${dateRange.startIso} and started_at < ${dateRange.endIso}`
            : tx``
        }
        ${
          unregisteredSpotOnly
            ? tx`and spot_id is null
                 and ((latitude is not null and longitude is not null) or wifi_ssid is not null)`
            : tx``
        }
      order by started_at desc
      limit ${limit + 1} offset ${offset}
    `) as unknown as StudySessionRow[];
    const categories = (await tx`
      select id, name, color from study_categories
    `) as unknown as Array<Pick<CategoryRow, "id" | "name" | "color">>;

    const catMap = new Map<string, Pick<CategoryRow, "name" | "color">>();
    for (const cat of categories) {
      catMap.set(cat.id, { name: cat.name, color: cat.color });
    }

    const hasMore = sessions.length > limit;
    const pageRows = hasMore ? sessions.slice(0, limit) : sessions;

    const items = pageRows.map((row) =>
      toAdminSessionDto(row, catMap.get(row.category_id) ?? { name: "Unknown", color: "#6B7280" })
    );

    return NextResponse.json({ sessions: items, has_more: hasMore }, { status: 200 });
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const parsed = await parseJsonObject(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const body = parsed.data;

  const categoryId = parseOptionalString(body.category_id);
  if (!categoryId) {
    return NextResponse.json({ error: "category_id is required." }, { status: 400 });
  }

  if (!body.started_at || !body.ended_at) {
    return NextResponse.json(
      { error: "started_at and ended_at are required for manual session creation." },
      { status: 400 }
    );
  }

  const startRes = parseOccurredAt(body.started_at);
  const endRes = parseOccurredAt(body.ended_at);
  if (!startRes.ok) {
    return NextResponse.json({ error: `started_at: ${startRes.error}` }, { status: 400 });
  }
  if (!endRes.ok) {
    return NextResponse.json({ error: `ended_at: ${endRes.error}` }, { status: 400 });
  }
  if (endRes.date.getTime() < startRes.date.getTime()) {
    return NextResponse.json({ error: "ended_at must be >= started_at." }, { status: 400 });
  }

  const spotId = parseOptionalString(body.spot_id) ?? null;
  if (!isUuid(categoryId)) {
    return NextResponse.json({ error: "Category not found." }, { status: 404 });
  }
  if (spotId !== null && !isUuid(spotId)) {
    return NextResponse.json({ error: "Spot not found." }, { status: 404 });
  }
  const startedAt = startRes.date;
  const endedAt = endRes.date;

  return withDb(async (tx) => {
    const [category] = (await tx`
      select id, name, color from study_categories where id = ${categoryId}
    `) as unknown as Array<Pick<CategoryRow, "id" | "name" | "color">>;
    if (!category) {
      return NextResponse.json({ error: "Category not found." }, { status: 404 });
    }

    let locationLabel = parseOptionalString(body.location_label) ?? "Other";
    if (spotId) {
      const [spot] = await tx`select id, name from study_spots where id = ${spotId}`;
      if (!spot) {
        return NextResponse.json({ error: "Spot not found." }, { status: 404 });
      }
      locationLabel = spot.name;
    }

    const settings = await getAppSettings(tx);
    const durationSec = Math.round((endedAt.getTime() - startedAt.getTime()) / 1000);
    const [inserted] = await tx`
      insert into study_sessions (
        user_id, category_id, spot_id, location_label, memo, tag_id, day_type,
        univ_period, started_at, ended_at, duration_sec, needs_review
      ) values (
        current_setting('app.user_id', true)::uuid,
        ${category.id},
        ${spotId},
        ${locationLabel},
        ${parseOptionalString(body.memo) ?? null},
        ${"web_manual"},
        ${getDayType(startedAt, settings.day_boundary_hour)},
        ${getUnivPeriod(startedAt, settings.univ_periods)},
        ${startedAt.toISOString()},
        ${endedAt.toISOString()},
        ${durationSec},
        false
      )
      returning ${tx.unsafe(SESSION_COLUMNS)}
    `;

    return NextResponse.json(
      { session: toAdminSessionDto(inserted as unknown as StudySessionRow, category) },
      { status: 201 }
    );
  });
}
