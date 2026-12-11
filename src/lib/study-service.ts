import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid, pgErrorCode, trySavepoint, type Tx } from "./db/client";
import { findMatchingSpot, isValidCoordinate } from "./geo";
import {
  getDayType,
  getLogicalDateJst,
  getLogicalDayBoundsUtc,
  getUnivPeriod,
} from "./time";
import type {
  AppSettingsRow,
  CategoryRow,
  SpotRow,
  StudySessionRow,
  UnivPeriod,
} from "./types";
import { fetchWeatherSnapshot } from "./weather";

const DEFAULT_UNIV_PERIODS: UnivPeriod[] = [
  { key: "morning", label: "朝", start: "04:00", end: "08:50" },
  { key: "period_1", label: "1限", start: "08:50", end: "10:20" },
  { key: "period_2", label: "2限", start: "10:30", end: "12:00" },
  { key: "lunch", label: "昼休み", start: "12:00", end: "13:00" },
  { key: "period_3", label: "3限", start: "13:00", end: "14:30" },
  { key: "period_4", label: "4限", start: "14:40", end: "16:10" },
  { key: "period_5", label: "5限", start: "16:20", end: "17:50" },
  { key: "after_school", label: "放課後", start: "17:50", end: "23:00" },
  { key: "late_night", label: "深夜", start: "23:00", end: "04:00" },
];

export const DEFAULT_APP_SETTINGS: AppSettingsRow = {
  id: 1,
  day_boundary_hour: 4,
  streak_min_minutes: 30,
  daily_goal_weekday_min: 180,
  daily_goal_weekend_min: 360,
  long_session_warn_min: 360,
  univ_periods: DEFAULT_UNIV_PERIODS,
  updated_at: new Date(0).toISOString(),
};

export interface StudyServiceError {
  ok: false;
  status: number;
  error: string;
}

export type ServiceResult<T> = ({ ok: true } & T) | StudyServiceError;

export function parseOptionalString(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseOccurredAt(value: unknown): { ok: true; date: Date } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, date: new Date() };
  }
  if (typeof value !== "string") {
    return { ok: false, error: "occurred_at must be an ISO 8601 timestamp string." };
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return { ok: false, error: "occurred_at is not a valid timestamp." };
  }
  return { ok: true, date };
}

export function parseCoordinates(
  latitude: unknown,
  longitude: unknown
): { ok: true; latitude: number | null; longitude: number | null } | { ok: false; error: string } {
  const hasLat = latitude !== undefined && latitude !== null && latitude !== "";
  const hasLng = longitude !== undefined && longitude !== null && longitude !== "";

  if (!hasLat && !hasLng) {
    return { ok: true, latitude: null, longitude: null };
  }
  if (hasLat !== hasLng) {
    return { ok: false, error: "Both latitude and longitude must be provided together." };
  }

  const latNum = typeof latitude === "number" ? latitude : Number(latitude);
  const lngNum = typeof longitude === "number" ? longitude : Number(longitude);

  if (!isValidCoordinate(latNum, lngNum)) {
    return { ok: false, error: "latitude/longitude values are out of valid WGS84 range." };
  }

  return { ok: true, latitude: latNum, longitude: lngNum };
}

const SETTINGS_COLUMNS = `day_boundary_hour, streak_min_minutes, daily_goal_weekday_min,
  daily_goal_weekend_min, long_session_warn_min, univ_periods, updated_at`;

/**
 * Study settings of the LifeOS user (`study_settings`, one row per user).
 * Falls back to the defaults when the user has no row yet.
 */
export async function getAppSettings(tx: Tx): Promise<AppSettingsRow> {
  const [row] = await tx.unsafe(`select ${SETTINGS_COLUMNS} from study_settings limit 1`);
  if (!row) {
    return DEFAULT_APP_SETTINGS;
  }
  return { id: DEFAULT_APP_SETTINGS.id, ...(row as unknown as Omit<AppSettingsRow, "id">) };
}

/**
 * @deprecated Old ypt-for-me database (supabase-js). Only for the dashboard /
 * analytics / admin code that has not moved to the LifeOS database yet
 * (LifeOS Study Step 18c / 18d). Remove once those are migrated.
 */
export async function getAppSettingsFromSupabase(supabase: SupabaseClient): Promise<AppSettingsRow> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();

  if (error || !data) {
    return DEFAULT_APP_SETTINGS;
  }

  return data as AppSettingsRow;
}

const CATEGORY_COLUMNS = "id, name, color, sort_order, is_archived, created_at";

export async function resolveCategory(
  tx: Tx,
  input: { category_id?: string | null; category_name?: string | null }
): Promise<CategoryRow | null> {
  if (input.category_id && isUuid(input.category_id)) {
    const [row] = await tx.unsafe(
      `select ${CATEGORY_COLUMNS} from study_categories where id = $1`,
      [input.category_id]
    );
    if (row) return row as unknown as CategoryRow;
  }

  if (input.category_name) {
    const [row] = await tx.unsafe(
      `select ${CATEGORY_COLUMNS} from study_categories where name = $1`,
      [input.category_name]
    );
    if (row) return row as unknown as CategoryRow;
  }

  return null;
}

async function computeTodayTotalMinutes(
  tx: Tx,
  referenceDate: Date,
  dayBoundaryHour: number
): Promise<number> {
  const logicalDate = getLogicalDateJst(referenceDate, dayBoundaryHour);
  const { startIso, endIso } = getLogicalDayBoundsUtc(logicalDate, dayBoundaryHour);

  const [row] = await tx`
    select coalesce(sum(duration_sec), 0)::int as total_sec
    from study_sessions
    where started_at >= ${startIso}
      and started_at < ${endIso}
      and duration_sec is not null
  `;

  return Math.round((Number(row?.total_sec) || 0) / 60);
}

export interface StudyStatusActive {
  is_active: true;
  active_session: {
    id: string;
    category_id: string;
    category_name: string;
    started_at: string;
  };
}

export interface StudyStatusIdle {
  is_active: false;
  last_category: { id: string; name: string } | null;
  categories: Array<{ id: string; name: string; color: string }>;
}

export async function getStudyStatus(
  tx: Tx
): Promise<ServiceResult<{ data: StudyStatusActive | StudyStatusIdle }>> {
  const [activeRow] = await tx`
    select s.id, s.category_id, s.started_at, c.name as category_name
    from study_sessions s
    left join study_categories c on c.id = s.category_id
    where s.ended_at is null
    limit 1
  `;

  if (activeRow) {
    return {
      ok: true,
      data: {
        is_active: true,
        active_session: {
          id: activeRow.id,
          category_id: activeRow.category_id,
          category_name: activeRow.category_name ?? "Unknown",
          started_at: activeRow.started_at,
        },
      },
    };
  }

  const categories = await tx`
    select id, name, color
    from study_categories
    where is_archived = false
    order by sort_order asc, created_at asc
  `;
  const [lastSession] = await tx`
    select category_id from study_sessions order by started_at desc limit 1
  `;

  const activeCategories = categories.map((c) => ({
    id: c.id as string,
    name: c.name as string,
    color: c.color as string,
  }));

  let lastCategory: { id: string; name: string } | null = null;
  if (lastSession?.category_id) {
    const matched = activeCategories.find((c) => c.id === lastSession.category_id);
    if (matched) {
      lastCategory = { id: matched.id, name: matched.name };
    }
  }
  if (!lastCategory && activeCategories.length > 0) {
    lastCategory = { id: activeCategories[0].id, name: activeCategories[0].name };
  }

  return {
    ok: true,
    data: {
      is_active: false,
      last_category: lastCategory,
      categories: activeCategories,
    },
  };
}

export interface StartStudyInput {
  client_event_id?: string | null;
  category_id?: string | null;
  category_name?: string | null;
  memo?: string | null;
  tag_id?: string | null;
  wifi_ssid?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  occurred_at?: Date;
  skip_weather?: boolean;
}

export interface StartStudyResponse {
  status: "started";
  already_exists: boolean;
  session_id: string;
  category_id: string;
  category_name: string;
  location_label: string;
  started_at: string;
}

async function findStartedByEventId(
  tx: Tx,
  clientEventId: string
): Promise<StartStudyResponse | null> {
  const [existing] = await tx`
    select s.id, s.category_id, s.location_label, s.started_at, c.name as category_name
    from study_sessions s
    left join study_categories c on c.id = s.category_id
    where s.start_event_id = ${clientEventId}
    limit 1
  `;
  if (!existing) {
    return null;
  }
  return {
    status: "started",
    already_exists: true,
    session_id: existing.id,
    category_id: existing.category_id,
    category_name: existing.category_name ?? "Unknown",
    location_label: existing.location_label,
    started_at: existing.started_at,
  };
}

export async function startStudySession(
  tx: Tx,
  input: StartStudyInput
): Promise<ServiceResult<{ data: StartStudyResponse }>> {
  // 1. Idempotency check by start_event_id
  if (input.client_event_id) {
    const existing = await findStartedByEventId(tx, input.client_event_id);
    if (existing) {
      return { ok: true, data: existing };
    }
  }

  // 2. Check if another session is currently active
  const [activeRow] = await tx`select id from study_sessions where ended_at is null limit 1`;
  if (activeRow) {
    return { ok: false, status: 409, error: "A study session is already active." };
  }

  // 3. Resolve category
  const category = await resolveCategory(tx, {
    category_id: input.category_id,
    category_name: input.category_name,
  });
  if (!category) {
    return {
      ok: false,
      status: 400,
      error: "Valid category_id or category_name is required.",
    };
  }

  // 4. Server-side enrichment (settings, nested spot match, non-blocking weather)
  const startedAt = input.occurred_at ?? new Date();
  const [settings, spots, weather] = await Promise.all([
    getAppSettings(tx),
    tx`
      select id, name, spot_group, latitude, longitude, radius_m, wifi_ssid, created_at
      from study_spots
    `,
    input.skip_weather
      ? Promise.resolve(null)
      : fetchWeatherSnapshot(input.latitude ?? null, input.longitude ?? null),
  ]);

  const spotMatch = findMatchingSpot(
    input.latitude ?? null,
    input.longitude ?? null,
    spots as unknown as SpotRow[],
    input.wifi_ssid ?? null
  );

  const dayType = getDayType(startedAt, settings.day_boundary_hour);
  const univPeriod = getUnivPeriod(startedAt, settings.univ_periods);

  // goal_id / project_id / task_id belong to LifeOS and are never written here.
  const inserted = await trySavepoint(tx, async (sp) => {
    const [row] = await sp`
      insert into study_sessions (
        user_id, category_id, spot_id, location_label, memo, tag_id, wifi_ssid,
        latitude, longitude, weather_code, temperature_c, pressure_hpa,
        pressure_diff_3h, pressure_diff_6h, day_type, univ_period,
        start_event_id, started_at
      ) values (
        current_setting('app.user_id', true)::uuid,
        ${category.id},
        ${spotMatch?.spot.id ?? null},
        ${spotMatch?.spot.name ?? "Other"},
        ${input.memo ?? null},
        ${input.tag_id ?? null},
        ${input.wifi_ssid ?? null},
        ${input.latitude ?? null},
        ${input.longitude ?? null},
        ${weather?.weather_code ?? null},
        ${weather?.temperature_c ?? null},
        ${weather?.pressure_hpa ?? null},
        ${weather?.pressure_diff_3h ?? null},
        ${weather?.pressure_diff_6h ?? null},
        ${dayType},
        ${univPeriod},
        ${input.client_event_id ?? null},
        ${startedAt.toISOString()}
      )
      returning id, category_id, location_label, started_at
    `;
    return row;
  });

  if (!inserted.ok) {
    if (pgErrorCode(inserted.error) === "23505") {
      // Race on the idempotency key vs. the single-active-session constraint
      if (input.client_event_id) {
        const raced = await findStartedByEventId(tx, input.client_event_id);
        if (raced) {
          return { ok: true, data: { ...raced, category_name: category.name } };
        }
      }
      return { ok: false, status: 409, error: "A study session is already active." };
    }
    throw inserted.error;
  }

  const row = inserted.value;
  return {
    ok: true,
    data: {
      status: "started",
      already_exists: false,
      session_id: row.id,
      category_id: row.category_id,
      category_name: category.name,
      location_label: row.location_label,
      started_at: row.started_at,
    },
  };
}

export interface StopStudyInput {
  client_event_id?: string | null;
  occurred_at?: Date;
}

export interface StopStudyResponse {
  status: "stopped";
  already_exists: boolean;
  session_id: string;
  category_name: string;
  duration_sec: number;
  duration_min: number;
  today_total_min: number;
}

async function findStoppedByEventId(
  tx: Tx,
  clientEventId: string,
  dayBoundaryHour: number,
  fallbackRefDate: Date
): Promise<StopStudyResponse | null> {
  const [existing] = await tx`
    select s.id, s.duration_sec, s.ended_at, c.name as category_name
    from study_sessions s
    left join study_categories c on c.id = s.category_id
    where s.stop_event_id = ${clientEventId}
    limit 1
  `;

  if (!existing) {
    return null;
  }

  const refDate = existing.ended_at ? new Date(existing.ended_at) : fallbackRefDate;
  const todayTotalMin = await computeTodayTotalMinutes(tx, refDate, dayBoundaryHour);
  const durationSec = existing.duration_sec ?? 0;

  return {
    status: "stopped",
    already_exists: true,
    session_id: existing.id,
    category_name: existing.category_name ?? "Unknown",
    duration_sec: durationSec,
    duration_min: Math.round(durationSec / 60),
    today_total_min: todayTotalMin,
  };
}

export async function stopStudySession(
  tx: Tx,
  input: StopStudyInput
): Promise<ServiceResult<{ data: StopStudyResponse }>> {
  const settings = await getAppSettings(tx);
  const now = input.occurred_at ?? new Date();

  // 1. Idempotency check by stop_event_id
  if (input.client_event_id) {
    const existing = await findStoppedByEventId(
      tx,
      input.client_event_id,
      settings.day_boundary_hour,
      now
    );
    if (existing) {
      return { ok: true, data: existing };
    }
  }

  // 2. Find active session
  const [activeRow] = await tx`
    select s.id, s.started_at, c.name as category_name
    from study_sessions s
    left join study_categories c on c.id = s.category_id
    where s.ended_at is null
    limit 1
  `;
  if (!activeRow) {
    return { ok: false, status: 404, error: "No active study session found." };
  }

  const session = activeRow as Pick<StudySessionRow, "id" | "started_at"> & {
    category_name: string | null;
  };
  const startedAt = new Date(session.started_at);
  const endedAt = now;

  if (endedAt.getTime() < startedAt.getTime()) {
    return {
      ok: false,
      status: 400,
      error: "occurred_at cannot be earlier than the session started_at.",
    };
  }

  const durationSec = Math.round((endedAt.getTime() - startedAt.getTime()) / 1000);

  const updated = await trySavepoint(tx, async (sp) => {
    const [row] = await sp`
      update study_sessions
      set ended_at = ${endedAt.toISOString()},
          duration_sec = ${durationSec},
          stop_event_id = ${input.client_event_id ?? null}
      where id = ${session.id}
        and ended_at is null
      returning id
    `;
    return row ?? null;
  });

  if (!updated.ok && pgErrorCode(updated.error) !== "23505") {
    throw updated.error;
  }

  if (!updated.ok || !updated.value) {
    // 23505 on stop_event_id, or 0 rows because a concurrent duplicate stop won:
    // report the peer's result when it used the same client_event_id.
    if (input.client_event_id) {
      const raced = await findStoppedByEventId(
        tx,
        input.client_event_id,
        settings.day_boundary_hour,
        endedAt
      );
      if (raced) {
        return { ok: true, data: raced };
      }
    }
    return updated.ok
      ? { ok: false, status: 404, error: "No active study session found." }
      : { ok: false, status: 500, error: "Failed to stop study session." };
  }

  const todayTotalMin = await computeTodayTotalMinutes(tx, endedAt, settings.day_boundary_hour);

  return {
    ok: true,
    data: {
      status: "stopped",
      already_exists: false,
      session_id: session.id,
      category_name: session.category_name ?? "Unknown",
      duration_sec: durationSec,
      duration_min: Math.round(durationSec / 60),
      today_total_min: todayTotalMin,
    },
  };
}
