import { parseOccurredAt, parseOptionalString } from "@/lib/study-service";
import {
  getDayType,
  getJstParts,
  getLogicalDateJst,
  getUnivPeriod,
} from "@/lib/time";
import type { StudySessionRow } from "@/lib/types";
import { error, json } from "../respond";
import { categoryLookup, findActiveSession, getDemoState, newDemoId, type DemoState } from "../store";

function todayTotalMinutes(state: DemoState, now: Date): number {
  const boundary = state.settings.day_boundary_hour;
  const today = getLogicalDateJst(now, boundary);
  const totalSec = state.sessions
    .filter((s) => s.duration_sec !== null && getLogicalDateJst(new Date(s.started_at), boundary) === today)
    .reduce((sum, s) => sum + (s.duration_sec ?? 0), 0);
  return Math.round(totalSec / 60);
}

function stopActive(state: DemoState, endedAt: Date) {
  const active = findActiveSession(state);
  if (!active) return { ok: false as const, status: 404, message: "No active study session found." };
  const startedAt = new Date(active.started_at);
  if (endedAt.getTime() < startedAt.getTime()) {
    return {
      ok: false as const,
      status: 400,
      message: "occurred_at cannot be earlier than the session started_at.",
    };
  }
  const durationSec = Math.round((endedAt.getTime() - startedAt.getTime()) / 1000);
  active.ended_at = endedAt.toISOString();
  active.duration_sec = durationSec;
  return {
    ok: true as const,
    data: {
      status: "stopped" as const,
      already_exists: false,
      session_id: active.id,
      category_name: categoryLookup(state, active.category_id).name,
      duration_sec: durationSec,
      duration_min: Math.round(durationSec / 60),
      today_total_min: todayTotalMinutes(state, endedAt),
    },
  };
}

/** POST /api/study/stop — "今すぐ計測を終了" on the Overview tab. */
export async function stopStudy(request: Request): Promise<Response> {
  let body: Record<string, unknown> = {};
  const rawText = await request.text();
  if (rawText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return error("Request body must be a JSON object.", 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return error("Invalid JSON payload.", 400);
    }
  }
  const occurred = parseOccurredAt(body.occurred_at);
  if (!occurred.ok) return error(occurred.error, 400);

  const result = stopActive(getDemoState(), occurred.date);
  if (!result.ok) return error(result.message, result.status);
  return json(result.data);
}

/** Picks where the pretend shortcut press happens, like the seed does for that time of day. */
function pickSpotForNow(state: DemoState, now: Date) {
  const isWeekday = getDayType(now, state.settings.day_boundary_hour) === "weekday";
  const { hour } = getJstParts(now);
  const preferredId = isWeekday && hour >= 8 && hour < 18 ? "spot-library" : "spot-home";
  return state.spots.find((s) => s.id === preferredId) ?? state.spots[0] ?? null;
}

/**
 * POST /api/study/toggle — the demo-only "pretend the shortcut was pressed" button.
 * Running → stops it. Idle → starts one with the requested or last-used category,
 * filling in place / weather / period the way the real shortcut flow would.
 */
export function toggleStudy(request: Request): Response {
  const state = getDemoState();
  const now = new Date();

  if (findActiveSession(state)) {
    const stopped = stopActive(state, now);
    if (!stopped.ok) return error(stopped.message, stopped.status);
    const { duration_min, today_total_min, category_name } = stopped.data;
    return json({
      action: "stopped",
      message: `お疲れ様！${category_name}を${duration_min}分集中しました（今日合計 ${today_total_min}分）`,
      ...stopped.data,
    });
  }

  const requestedCategoryId =
    parseOptionalString(new URL(request.url).searchParams.get("category_id")) ?? null;
  const lastUsed = [...state.sessions]
    .sort((a, b) => b.started_at.localeCompare(a.started_at))
    .find((s) => state.categories.some((c) => c.id === s.category_id && !c.is_archived));
  const fallback = state.categories.find((c) => !c.is_archived);
  if (requestedCategoryId && !state.categories.some((c) => c.id === requestedCategoryId)) {
    return error("Category not found.", 404);
  }
  const categoryId = requestedCategoryId ?? lastUsed?.category_id ?? fallback?.id ?? null;
  const category = state.categories.find((c) => c.id === categoryId);
  if (!category) {
    return error("No category available. Create a category in /admin first.", 409);
  }

  const spot = pickSpotForNow(state, now);
  const latestWeather = [...state.sessions]
    .filter((s) => s.pressure_hpa !== null)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
  const startedIso = now.toISOString();
  const row: StudySessionRow = {
    id: newDemoId("s"),
    category_id: category.id,
    spot_id: spot?.id ?? null,
    location_label: spot?.name ?? "Other",
    memo: null,
    tag_id: "demo_button",
    wifi_ssid: spot?.wifi_ssid ?? null,
    latitude: spot?.latitude ?? null,
    longitude: spot?.longitude ?? null,
    weather_code: latestWeather?.weather_code ?? 1,
    temperature_c: latestWeather?.temperature_c ?? 12,
    pressure_hpa: latestWeather?.pressure_hpa ?? 1012,
    pressure_diff_3h: latestWeather?.pressure_diff_3h ?? 0,
    pressure_diff_6h: latestWeather?.pressure_diff_6h ?? 0,
    day_type: getDayType(now, state.settings.day_boundary_hour),
    univ_period: getUnivPeriod(now, state.settings.univ_periods),
    needs_review: false,
    start_event_id: null,
    stop_event_id: null,
    started_at: startedIso,
    ended_at: null,
    duration_sec: null,
    created_at: startedIso,
  };
  state.sessions.push(row);

  return json(
    {
      action: "started",
      message: `開始しました：${category.name}（${row.location_label}）`,
      status: "started",
      already_exists: false,
      session_id: row.id,
      category_name: category.name,
      location_label: row.location_label,
      started_at: startedIso,
    },
    201
  );
}
