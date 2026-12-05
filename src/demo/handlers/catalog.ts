import {
  isValidHexColor,
  isValidSpotGroup,
  parseJsonObject,
  validateUnivPeriods,
} from "@/lib/admin-validation";
import { findMatchingSpot, parseSpotWifiSsids } from "@/lib/geo";
import { parseCoordinates, parseOptionalString } from "@/lib/study-service";
import { getUnivPeriod } from "@/lib/time";
import type {
  AppSettingsRow,
  CategoryRow,
  SpotRow,
  UnregisteredWifiSsidItem,
} from "@/lib/types";
import { error, json } from "../respond";
import { getDemoState, newDemoId, nowIso } from "../store";

// ---------- categories ----------

function sortedCategories(categories: CategoryRow[]): CategoryRow[] {
  return [...categories].sort(
    (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)
  );
}

export function listCategories(): Response {
  return json({ categories: sortedCategories(getDemoState().categories) });
}

export async function createCategory(request: Request): Promise<Response> {
  const state = getDemoState();
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return error(parsed.error, 400);
  const body = parsed.data;

  const name = parseOptionalString(body.name);
  if (!name) return error("name is required.", 400);
  const color = body.color ?? "#3B82F6";
  if (!isValidHexColor(color)) return error("color must be a valid #RRGGBB hex string.", 400);
  let sortOrder = 0;
  if (body.sort_order !== undefined) {
    if (typeof body.sort_order !== "number" || !Number.isInteger(body.sort_order)) {
      return error("sort_order must be an integer.", 400);
    }
    sortOrder = body.sort_order;
  }
  if (state.categories.some((c) => c.name === name)) {
    return error("Category name already exists.", 409);
  }

  const category: CategoryRow = {
    id: newDemoId("cat"),
    name,
    color,
    sort_order: sortOrder,
    is_archived: false,
    created_at: nowIso(),
  };
  state.categories.push(category);
  return json({ category }, 201);
}

export async function updateCategory(request: Request): Promise<Response> {
  const state = getDemoState();
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return error(parsed.error, 400);
  const body = parsed.data;

  const id = parseOptionalString(body.id);
  if (!id) return error("id is required.", 400);

  const updates: Partial<CategoryRow> = {};
  if (body.name !== undefined) {
    const name = parseOptionalString(body.name);
    if (!name) return error("name must be non-empty.", 400);
    updates.name = name;
  }
  if (body.color !== undefined) {
    if (!isValidHexColor(body.color)) return error("color must be a valid #RRGGBB hex string.", 400);
    updates.color = body.color;
  }
  if (body.sort_order !== undefined) {
    if (typeof body.sort_order !== "number" || !Number.isInteger(body.sort_order)) {
      return error("sort_order must be an integer.", 400);
    }
    updates.sort_order = body.sort_order;
  }
  if (body.is_archived !== undefined) {
    if (typeof body.is_archived !== "boolean") return error("is_archived must be a boolean.", 400);
    updates.is_archived = body.is_archived;
  }
  if (Object.keys(updates).length === 0) return error("No updatable fields provided.", 400);

  const category = state.categories.find((c) => c.id === id);
  if (!category) return error("Category not found.", 404);
  if (updates.name && state.categories.some((c) => c.id !== id && c.name === updates.name)) {
    return error("Category name already exists.", 409);
  }

  Object.assign(category, updates);
  return json({ category });
}

// ---------- spots ----------

export function listSpots(): Response {
  const state = getDemoState();
  const spots = [...state.spots].sort((a, b) => a.created_at.localeCompare(b.created_at));

  const registeredSsids = new Set<string>();
  for (const spot of spots) {
    for (const ssid of parseSpotWifiSsids(spot.wifi_ssid)) registeredSsids.add(ssid);
  }

  const unregistered = new Map<string, UnregisteredWifiSsidItem>();
  const byNewest = [...state.sessions].sort((a, b) => b.started_at.localeCompare(a.started_at));
  for (const row of byNewest) {
    const ssid = row.wifi_ssid?.trim() ?? "";
    if (!ssid || registeredSsids.has(ssid)) continue;
    const existing = unregistered.get(ssid);
    if (existing) {
      existing.session_count += 1;
    } else {
      unregistered.set(ssid, {
        ssid,
        session_count: 1,
        last_seen_at: row.started_at,
        last_location_label: row.location_label || "Other",
      });
    }
  }

  return json({
    spots,
    unregistered_wifi_ssids: Array.from(unregistered.values()).sort(
      (a, b) => b.session_count - a.session_count
    ),
  });
}

function parseRadius(raw: unknown): number | null {
  const radius = Number(raw);
  return Number.isInteger(radius) && radius > 0 && radius <= 50_000 ? radius : null;
}

export async function createSpot(request: Request): Promise<Response> {
  const state = getDemoState();
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return error(parsed.error, 400);
  const body = parsed.data;

  const name = parseOptionalString(body.name);
  if (!name) return error("name is required.", 400);
  const spotGroup = body.spot_group ?? "Other";
  if (!isValidSpotGroup(spotGroup)) {
    return error("spot_group must be one of Home, Univ, Cafe, Other.", 400);
  }
  const coords = parseCoordinates(body.latitude, body.longitude);
  if (!coords.ok || coords.latitude === null || coords.longitude === null) {
    return error(coords.ok ? "latitude and longitude are required." : coords.error, 400);
  }
  const radiusM = body.radius_m === undefined ? 50 : parseRadius(body.radius_m);
  if (radiusM === null) return error("radius_m must be an integer between 1 and 50000.", 400);
  if (state.spots.some((s) => s.name === name)) return error("Spot name already exists.", 409);

  const spot: SpotRow = {
    id: newDemoId("spot"),
    name,
    spot_group: spotGroup,
    latitude: coords.latitude,
    longitude: coords.longitude,
    radius_m: radiusM,
    wifi_ssid: parseOptionalString(body.wifi_ssid) ?? null,
    created_at: nowIso(),
  };
  state.spots.push(spot);
  return json({ spot }, 201);
}

export async function updateSpot(request: Request): Promise<Response> {
  const state = getDemoState();
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return error(parsed.error, 400);
  const body = parsed.data;

  const id = parseOptionalString(body.id);
  if (!id) return error("id is required.", 400);

  const updates: Partial<SpotRow> = {};
  if (body.name !== undefined) {
    const name = parseOptionalString(body.name);
    if (!name) return error("name must be non-empty.", 400);
    updates.name = name;
  }
  if (body.spot_group !== undefined) {
    if (!isValidSpotGroup(body.spot_group)) {
      return error("spot_group must be one of Home, Univ, Cafe, Other.", 400);
    }
    updates.spot_group = body.spot_group;
  }
  if (body.latitude !== undefined || body.longitude !== undefined) {
    const coords = parseCoordinates(body.latitude, body.longitude);
    if (!coords.ok || coords.latitude === null || coords.longitude === null) {
      return error(coords.ok ? "Both latitude and longitude are required." : coords.error, 400);
    }
    updates.latitude = coords.latitude;
    updates.longitude = coords.longitude;
  }
  if (body.radius_m !== undefined) {
    const radiusM = parseRadius(body.radius_m);
    if (radiusM === null) return error("radius_m must be an integer between 1 and 50000.", 400);
    updates.radius_m = radiusM;
  }
  if (body.wifi_ssid !== undefined) {
    updates.wifi_ssid = parseOptionalString(body.wifi_ssid) ?? null;
  }
  if (Object.keys(updates).length === 0) return error("No updatable fields provided.", 400);

  const spot = state.spots.find((s) => s.id === id);
  if (!spot) return error("Spot not found.", 404);
  if (updates.name && state.spots.some((s) => s.id !== id && s.name === updates.name)) {
    return error("Spot name already exists.", 409);
  }

  Object.assign(spot, updates);
  return json({ spot });
}

export function deleteSpot(request: Request): Response {
  const state = getDemoState();
  const id = parseOptionalString(new URL(request.url).searchParams.get("id"));
  if (!id) return error("id query parameter is required.", 400);
  const index = state.spots.findIndex((s) => s.id === id);
  if (index === -1) return error("Spot not found.", 404);
  state.spots.splice(index, 1);
  // Production sets spot_id to NULL on delete (foreign key ON DELETE SET NULL)
  for (const session of state.sessions) {
    if (session.spot_id === id) session.spot_id = null;
  }
  return json({ deleted_id: id });
}

/** POST /api/admin/spots/[id]/reapply — re-match past sessions against the registered spots. */
export async function reapplySpot(request: Request, id: string): Promise<Response> {
  const state = getDemoState();
  let includeAll = false;
  const rawText = await request.text();
  if (rawText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return error("Request body must be a JSON object.", 400);
      }
      const rawIncludeAll = (parsed as Record<string, unknown>).include_all;
      if (rawIncludeAll !== undefined && typeof rawIncludeAll !== "boolean") {
        return error("include_all must be a boolean.", 400);
      }
      includeAll = rawIncludeAll ?? false;
    } catch {
      return error("Invalid JSON payload.", 400);
    }
  }

  if (!state.spots.some((s) => s.id === id)) return error("Spot not found.", 404);

  let evaluatedCount = 0;
  let updatedCount = 0;
  for (const row of state.sessions) {
    const hasLocation = (row.latitude !== null && row.longitude !== null) || row.wifi_ssid !== null;
    if (!hasLocation) continue;
    if (!includeAll && row.spot_id !== null) continue;
    evaluatedCount += 1;
    const match = findMatchingSpot(row.latitude, row.longitude, state.spots, row.wifi_ssid);
    const nextSpotId = match?.spot.id ?? null;
    const nextLabel = match?.spot.name ?? "Other";
    if (row.spot_id !== nextSpotId || row.location_label !== nextLabel) {
      row.spot_id = nextSpotId;
      row.location_label = nextLabel;
      updatedCount += 1;
    }
  }

  return json({
    evaluated_count: evaluatedCount,
    updated_count: updatedCount,
    failed_count: 0,
    failed_session_ids: [],
  });
}

// ---------- settings ----------

export function getSettings(): Response {
  return json({ settings: getDemoState().settings });
}

const INT_SETTINGS: Array<{ key: keyof AppSettingsRow; min: number; max: number; message: string }> = [
  { key: "day_boundary_hour", min: 0, max: 6, message: "day_boundary_hour must be an integer between 0 and 6." },
  { key: "streak_min_minutes", min: 0, max: 1440, message: "streak_min_minutes must be an integer between 0 and 1440." },
  { key: "daily_goal_weekday_min", min: 1, max: 1440, message: "daily_goal_weekday_min must be an integer between 1 and 1440." },
  { key: "daily_goal_weekend_min", min: 1, max: 1440, message: "daily_goal_weekend_min must be an integer between 1 and 1440." },
  { key: "long_session_warn_min", min: 1, max: 2880, message: "long_session_warn_min must be an integer between 1 and 2880." },
];

export async function updateSettings(request: Request): Promise<Response> {
  const state = getDemoState();
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return error(parsed.error, 400);
  const body = parsed.data;
  const updates: Partial<AppSettingsRow> = {};

  for (const { key, min, max, message } of INT_SETTINGS) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      return error(message, 400);
    }
    (updates as Record<string, unknown>)[key] = value;
  }

  if (body.univ_periods !== undefined) {
    const periodsRes = validateUnivPeriods(body.univ_periods);
    if (!periodsRes.ok) return error(periodsRes.error, 400);
    updates.univ_periods = periodsRes.periods;
  }

  if (Object.keys(updates).length === 0) return error("No updatable fields provided.", 400);

  state.settings = { ...state.settings, ...updates, updated_at: nowIso() };
  return json({ settings: state.settings });
}

/** POST /api/admin/settings/reapply-periods — re-tag every session with the current timetable. */
export function reapplyPeriods(): Response {
  const state = getDemoState();
  let updatedCount = 0;
  for (const row of state.sessions) {
    const next = getUnivPeriod(new Date(row.started_at), state.settings.univ_periods);
    if (row.univ_period !== next) {
      row.univ_period = next;
      updatedCount += 1;
    }
  }
  return json({
    evaluated_count: state.sessions.length,
    updated_count: updatedCount,
    failed_count: 0,
    failed_session_ids: [],
  });
}
