import { parseJsonObject } from "@/lib/admin-validation";
import { parseOccurredAt, parseOptionalString } from "@/lib/study-service";
import { getDayType, getLogicalDateJst, getUnivPeriod } from "@/lib/time";
import { toAdminSessionDto, type StudySessionRow } from "@/lib/types";
import { error, json } from "../respond";
import { categoryLookup, getDemoState, newDemoId } from "../store";

function isValidCalendarYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() + 1 === m && date.getUTCDate() === d;
}

function isUnregisteredSpotSession(row: StudySessionRow): boolean {
  const hasCoords = row.latitude !== null && row.longitude !== null;
  return row.spot_id === null && (hasCoords || row.wifi_ssid !== null);
}

/** GET /api/admin/sessions — filters and paging mirror the production route. */
export function listSessions(request: Request): Response {
  const state = getDemoState();
  const url = new URL(request.url);
  const needsReviewOnly = url.searchParams.get("needs_review") === "true";
  const unregisteredSpotOnly = url.searchParams.get("unregistered_spot") === "true";
  const categoryFilter = parseOptionalString(url.searchParams.get("category_id")) ?? null;
  const locationFilter = parseOptionalString(url.searchParams.get("location")) ?? null;
  const dateFilter = parseOptionalString(url.searchParams.get("date")) ?? null;
  if (dateFilter !== null && !isValidCalendarYmd(dateFilter)) {
    return error("date query parameter must be a valid YYYY-MM-DD calendar date.", 400);
  }
  const rawLimit = Number(url.searchParams.get("limit") ?? 50);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 50;
  const rawOffset = Number(url.searchParams.get("offset") ?? 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;

  const boundary = state.settings.day_boundary_hour;
  const filtered = state.sessions
    .filter((row) => {
      if (needsReviewOnly && !row.needs_review) return false;
      if (categoryFilter && row.category_id !== categoryFilter) return false;
      if (locationFilter && row.location_label !== locationFilter) return false;
      if (dateFilter && getLogicalDateJst(new Date(row.started_at), boundary) !== dateFilter) {
        return false;
      }
      if (unregisteredSpotOnly && !isUnregisteredSpotSession(row)) return false;
      return true;
    })
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());

  const page = filtered.slice(offset, offset + limit);
  return json({
    sessions: page.map((row) => toAdminSessionDto(row, categoryLookup(state, row.category_id))),
    has_more: filtered.length > offset + limit,
  });
}

/** POST /api/admin/sessions — manual session creation. */
export async function createSession(request: Request): Promise<Response> {
  const state = getDemoState();
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return error(parsed.error, 400);
  const body = parsed.data;

  const categoryId = parseOptionalString(body.category_id);
  if (!categoryId) return error("category_id is required.", 400);
  if (!body.started_at || !body.ended_at) {
    return error("started_at and ended_at are required for manual session creation.", 400);
  }
  const startRes = parseOccurredAt(body.started_at);
  const endRes = parseOccurredAt(body.ended_at);
  if (!startRes.ok) return error(`started_at: ${startRes.error}`, 400);
  if (!endRes.ok) return error(`ended_at: ${endRes.error}`, 400);
  if (endRes.date.getTime() < startRes.date.getTime()) {
    return error("ended_at must be >= started_at.", 400);
  }

  const category = state.categories.find((c) => c.id === categoryId);
  if (!category) return error("Category not found.", 404);

  const spotId = parseOptionalString(body.spot_id) ?? null;
  let locationLabel = parseOptionalString(body.location_label) ?? "Other";
  if (spotId) {
    const spot = state.spots.find((s) => s.id === spotId);
    if (!spot) return error("Spot not found.", 404);
    locationLabel = spot.name;
  }

  const startedIso = startRes.date.toISOString();
  const row: StudySessionRow = {
    id: newDemoId("s"),
    category_id: category.id,
    spot_id: spotId,
    location_label: locationLabel,
    memo: parseOptionalString(body.memo) ?? null,
    tag_id: "web_manual",
    wifi_ssid: null,
    latitude: null,
    longitude: null,
    weather_code: null,
    temperature_c: null,
    pressure_hpa: null,
    pressure_diff_3h: null,
    pressure_diff_6h: null,
    day_type: getDayType(startRes.date, state.settings.day_boundary_hour),
    univ_period: getUnivPeriod(startRes.date, state.settings.univ_periods),
    needs_review: false,
    start_event_id: null,
    stop_event_id: null,
    started_at: startedIso,
    ended_at: endRes.date.toISOString(),
    duration_sec: Math.round((endRes.date.getTime() - startRes.date.getTime()) / 1000),
    created_at: new Date().toISOString(),
  };
  state.sessions.push(row);
  return json({ session: toAdminSessionDto(row, category) }, 201);
}

/** PATCH /api/admin/sessions/[id] */
export async function updateSession(request: Request, id: string): Promise<Response> {
  const state = getDemoState();
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return error(parsed.error, 400);
  const body = parsed.data;

  const current = state.sessions.find((s) => s.id === id);
  if (!current) return error("Session not found.", 404);

  const updates: Partial<StudySessionRow> = {};
  let nextStartedAt = new Date(current.started_at);
  let nextEndedAt: Date | null = current.ended_at ? new Date(current.ended_at) : null;

  if (body.started_at !== undefined) {
    if (typeof body.started_at !== "string" || body.started_at.trim().length === 0) {
      return error("started_at must be a non-empty ISO 8601 timestamp string.", 400);
    }
    const res = parseOccurredAt(body.started_at);
    if (!res.ok) return error(`started_at: ${res.error}`, 400);
    nextStartedAt = res.date;
    updates.started_at = nextStartedAt.toISOString();
    updates.day_type = getDayType(nextStartedAt, state.settings.day_boundary_hour);
    updates.univ_period = getUnivPeriod(nextStartedAt, state.settings.univ_periods);
  }

  if (body.ended_at !== undefined) {
    if (body.ended_at === null) {
      nextEndedAt = null;
      updates.ended_at = null;
      updates.duration_sec = null;
    } else {
      if (typeof body.ended_at !== "string" || body.ended_at.trim().length === 0) {
        return error("ended_at must be null or a non-empty ISO 8601 timestamp string.", 400);
      }
      const res = parseOccurredAt(body.ended_at);
      if (!res.ok) return error(`ended_at: ${res.error}`, 400);
      nextEndedAt = res.date;
      updates.ended_at = nextEndedAt.toISOString();
    }
  }

  if (nextEndedAt !== null) {
    if (nextEndedAt.getTime() < nextStartedAt.getTime()) {
      return error("ended_at must be >= started_at.", 400);
    }
    if (body.started_at !== undefined || body.ended_at !== undefined) {
      updates.duration_sec = Math.round((nextEndedAt.getTime() - nextStartedAt.getTime()) / 1000);
    }
  }

  if (body.category_id !== undefined) {
    const categoryId = parseOptionalString(body.category_id);
    if (!categoryId) return error("category_id must be a non-empty string.", 400);
    if (!state.categories.some((c) => c.id === categoryId)) {
      return error("Category not found.", 404);
    }
    updates.category_id = categoryId;
  }

  if (body.spot_id !== undefined) {
    if (body.spot_id === null || body.spot_id === "") {
      updates.spot_id = null;
      if (body.location_label === undefined) updates.location_label = "Other";
    } else {
      const spotId = parseOptionalString(body.spot_id);
      if (!spotId) return error("Invalid spot_id.", 400);
      const spot = state.spots.find((s) => s.id === spotId);
      if (!spot) return error("Spot not found.", 404);
      updates.spot_id = spot.id;
      updates.location_label = spot.name;
    }
  }

  if (body.location_label !== undefined) {
    const label = parseOptionalString(body.location_label);
    if (!label) return error("location_label must be non-empty.", 400);
    updates.location_label = label;
  }

  if (body.memo !== undefined) {
    updates.memo = parseOptionalString(body.memo) ?? null;
  }

  if (body.needs_review !== undefined) {
    if (typeof body.needs_review !== "boolean") return error("needs_review must be a boolean.", 400);
    updates.needs_review = body.needs_review;
  }

  if (Object.keys(updates).length === 0) return error("No updatable fields provided.", 400);

  // Production enforces "at most one running session" with a unique index
  const reopening = updates.ended_at === null && current.ended_at !== null;
  if (reopening && state.sessions.some((s) => s.id !== id && s.ended_at === null)) {
    return error("Cannot reopen session while another session is active.", 409);
  }

  Object.assign(current, updates);
  return json({ session: toAdminSessionDto(current, categoryLookup(state, current.category_id)) });
}

/** DELETE /api/admin/sessions/[id] */
export function deleteSession(id: string): Response {
  const state = getDemoState();
  const index = state.sessions.findIndex((s) => s.id === id);
  if (index === -1) return error("Session not found.", 404);
  state.sessions.splice(index, 1);
  return json({ deleted_id: id });
}
