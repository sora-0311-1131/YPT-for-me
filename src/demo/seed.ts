import {
  addDaysToYmd,
  getDayType,
  getDayTypeForLogicalDate,
  getLogicalDateJst,
  getUnivPeriod,
} from "@/lib/time";
import type { AppSettingsRow, CategoryRow, SpotRow, StudySessionRow } from "@/lib/types";
import type { DemoState } from "./store";

/** How many logical days of history the seed covers (Analytics defaults to 90 days). */
export const SEED_DAYS = 90;
/** Days before today that hold the "forgot to stop" session waiting for review. */
export const REVIEW_DAY_OFFSET = 3;
/** Days before today that hold sessions recorded at an unregistered Wi-Fi spot. */
export const UNREGISTERED_DAY_OFFSETS = [5, 9] as const;
export const UNREGISTERED_SSID = "friend-house-wifi";
/** The most recent days are guaranteed to have at least one session, so the streak shows. */
const GUARANTEED_STREAK_DAYS = 14;

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;

/** Small deterministic PRNG so every visitor sees the same seeded history. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pickWeighted<T>(rng: () => number, items: Array<[T, number]>): T {
  const total = items.reduce((sum, [, w]) => sum + w, 0);
  let r = rng() * total;
  for (const [item, w] of items) {
    r -= w;
    if (r <= 0) return item;
  }
  return items[items.length - 1][0];
}

/** JST wall-clock time on a logical date. `hour` may exceed 24 for after-midnight times. */
function jstDate(ymd: string, hour: number, minute = 0): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0) + (hour * 60 + minute) * MINUTE_MS - JST_OFFSET_MS);
}

export const DEFAULT_DEMO_SETTINGS: AppSettingsRow = {
  id: 1,
  day_boundary_hour: 4,
  streak_min_minutes: 30,
  daily_goal_weekday_min: 180,
  daily_goal_weekend_min: 360,
  long_session_warn_min: 360,
  univ_periods: [
    { key: "morning", label: "朝", start: "04:00", end: "08:50" },
    { key: "period_1", label: "1限", start: "08:50", end: "10:20" },
    { key: "period_2", label: "2限", start: "10:30", end: "12:00" },
    { key: "lunch", label: "昼休み", start: "12:00", end: "13:00" },
    { key: "period_3", label: "3限", start: "13:00", end: "14:30" },
    { key: "period_4", label: "4限", start: "14:40", end: "16:10" },
    { key: "period_5", label: "5限", start: "16:20", end: "17:50" },
    { key: "after_school", label: "放課後", start: "17:50", end: "23:00" },
    { key: "late_night", label: "深夜", start: "23:00", end: "04:00" },
  ],
  updated_at: "2026-11-25T00:00:00.000Z",
};

const CREATED_AT = "2026-09-01T00:00:00.000Z";

function seedCategories(): CategoryRow[] {
  return [
    { id: "cat-math", name: "数学", color: "#3B82F6", sort_order: 0, is_archived: false, created_at: CREATED_AT },
    { id: "cat-english", name: "英語", color: "#EF4444", sort_order: 1, is_archived: false, created_at: CREATED_AT },
    { id: "cat-programming", name: "プログラミング", color: "#10B981", sort_order: 2, is_archived: false, created_at: CREATED_AT },
    { id: "cat-research", name: "研究", color: "#8B5CF6", sort_order: 3, is_archived: false, created_at: CREATED_AT },
    { id: "cat-reading", name: "読書", color: "#F59E0B", sort_order: 4, is_archived: false, created_at: CREATED_AT },
  ];
}

/** Fictional places and Wi-Fi names: nothing here points at the owner's real locations. */
function seedSpots(): SpotRow[] {
  return [
    { id: "spot-home", name: "自宅", spot_group: "Home", latitude: 35.6581, longitude: 139.7017, radius_m: 50, wifi_ssid: "home-wifi", created_at: CREATED_AT },
    { id: "spot-library", name: "大学図書館", spot_group: "Univ", latitude: 35.7128, longitude: 139.7621, radius_m: 80, wifi_ssid: "univ-library", created_at: CREATED_AT },
    { id: "spot-lab", name: "研究室", spot_group: "Univ", latitude: 35.7136, longitude: 139.7633, radius_m: 40, wifi_ssid: "lab-5g", created_at: CREATED_AT },
    { id: "spot-cafe", name: "駅前カフェ", spot_group: "Cafe", latitude: 35.6896, longitude: 139.7006, radius_m: 60, wifi_ssid: "cafe-free-wifi", created_at: CREATED_AT },
  ];
}

const MEMOS = ["過去問 第3回", "論文読み", "単語 300 個", "課題レポート", "実装の続き", "復習"];

interface DayWeather {
  weather_code: number;
  temperature_c: number;
  pressure_hpa: number;
  pressure_diff_3h: number;
  pressure_diff_6h: number;
}

function weatherForDay(rng: () => number, dayIndex: number): DayWeather {
  // A slow wave plus noise spans roughly 998–1026 hPa, so every pressure band gets data
  const pressure = Math.round((1012 + 9 * Math.sin(dayIndex / 4.5) + (rng() - 0.5) * 8) * 10) / 10;
  const diff6h = Math.round(((rng() - 0.55) * 8) * 10) / 10;
  const weatherCode =
    pressure < 1005
      ? pickWeighted(rng, [[61, 3], [63, 2], [80, 2], [3, 1]])
      : pressure > 1016
        ? pickWeighted(rng, [[0, 3], [1, 2], [2, 1]])
        : pickWeighted(rng, [[1, 2], [2, 2], [3, 2], [61, 1]]);
  return {
    weather_code: weatherCode,
    temperature_c: Math.round((6 + rng() * 10) * 10) / 10,
    pressure_hpa: pressure,
    pressure_diff_3h: Math.round(diff6h * 0.5 * 10) / 10,
    pressure_diff_6h: diff6h,
  };
}

interface SessionDraft {
  start: Date;
  durationMin: number;
  categoryId: string;
  spot: SpotRow | null;
  wifiSsid: string | null;
  latitude: number | null;
  longitude: number | null;
  needsReview?: boolean;
}

export function createSeed(now: Date): DemoState {
  const settings: AppSettingsRow = {
    ...DEFAULT_DEMO_SETTINGS,
    univ_periods: DEFAULT_DEMO_SETTINGS.univ_periods.map((p) => ({ ...p })),
  };
  const categories = seedCategories();
  const spots = seedSpots();
  const spotById = new Map(spots.map((s) => [s.id, s]));
  const todayYmd = getLogicalDateJst(now, settings.day_boundary_hour);
  const sessions: StudySessionRow[] = [];

  for (let offset = SEED_DAYS - 1; offset >= 0; offset -= 1) {
    const ymd = addDaysToYmd(todayYmd, -offset);
    const rng = mulberry32(hashString(ymd));
    const isWeekday = getDayTypeForLogicalDate(ymd) === "weekday";
    const weather = weatherForDay(rng, SEED_DAYS - offset);
    const lowPressure = weather.pressure_hpa < 1005;

    let count = pickWeighted(rng, [[0, 0.1], [1, 0.22], [2, 0.34], [3, 0.24], [4, 0.1]]);
    if (offset < GUARANTEED_STREAK_DAYS) count = Math.max(1, count);

    // Candidate start hours: weekdays follow the timetable, weekends start later
    let slots = isWeekday ? [9, 13, 16.5, 20, 22.5] : [10, 14, 17, 21, 23];
    if (offset === REVIEW_DAY_OFFSET) {
      slots = slots.filter((h) => h < 18); // leave the evening free for the review session
    }
    const chosen = slots
      .map((h) => ({ h, r: rng() }))
      .sort((a, b) => a.r - b.r)
      .slice(0, Math.min(count, slots.length))
      .map((x) => x.h)
      .sort((a, b) => a - b);

    const drafts: SessionDraft[] = [];
    let prevEnd: Date | null = null;
    for (const hour of chosen) {
      let start = jstDate(ymd, hour, Math.floor(rng() * 45));
      if (prevEnd && start.getTime() < prevEnd.getTime() + 15 * MINUTE_MS) {
        start = new Date(prevEnd.getTime() + 15 * MINUTE_MS);
      }
      let durationMin = 30 + Math.floor(rng() * 90);
      if (lowPressure) durationMin = Math.max(30, Math.round(durationMin * 0.6));

      const spotId: string =
        isWeekday && hour < 18
          ? pickWeighted(rng, [["spot-library", 0.55], ["spot-lab", 0.35], ["spot-cafe", 0.1]])
          : pickWeighted(rng, [["spot-home", 0.7], ["spot-cafe", 0.3]]);
      const spot = spotById.get(spotId) ?? null;
      const categoryId: string = pickWeighted(rng, [
        ["cat-math", 0.25],
        ["cat-english", 0.2],
        ["cat-programming", 0.25],
        ["cat-research", isWeekday ? 0.25 : 0.1],
        ["cat-reading", hour >= 20 ? 0.25 : 0.05],
      ]);

      drafts.push({
        start,
        durationMin,
        categoryId,
        spot,
        wifiSsid: spot && rng() < 0.85 ? spot.wifi_ssid : null,
        latitude: spot ? spot.latitude + (rng() - 0.5) * 0.0004 : null,
        longitude: spot ? spot.longitude + (rng() - 0.5) * 0.0004 : null,
      });
      prevEnd = new Date(start.getTime() + durationMin * MINUTE_MS);
    }

    if (offset === REVIEW_DAY_OFFSET) {
      // Forgot to stop in the lab: a long overnight session flagged for review
      const lab = spotById.get("spot-lab") ?? null;
      drafts.push({
        start: jstDate(ymd, 20, 30),
        durationMin: 9 * 60 + 40,
        categoryId: "cat-research",
        spot: lab,
        wifiSsid: lab?.wifi_ssid ?? null,
        latitude: lab?.latitude ?? null,
        longitude: lab?.longitude ?? null,
        needsReview: true,
      });
    }

    if ((UNREGISTERED_DAY_OFFSETS as readonly number[]).includes(offset)) {
      // Studied at a friend's place: the Wi-Fi and coordinates match no registered spot
      const last = drafts[drafts.length - 1];
      const start = last
        ? new Date(last.start.getTime() + (last.durationMin + 30) * MINUTE_MS)
        : jstDate(ymd, 15);
      drafts.push({
        start,
        durationMin: 50 + Math.floor(rng() * 40),
        categoryId: "cat-english",
        spot: null,
        wifiSsid: UNREGISTERED_SSID,
        latitude: 35.6702,
        longitude: 139.7745,
      });
    }

    drafts.forEach((draft, index) => {
      const end = new Date(draft.start.getTime() + draft.durationMin * MINUTE_MS);
      // Today only keeps sessions that have already finished
      if (end.getTime() > now.getTime() - 2 * MINUTE_MS) return;
      const startIso = draft.start.toISOString();
      sessions.push({
        id: `s-${ymd}-${index}`,
        category_id: draft.categoryId,
        spot_id: draft.spot?.id ?? null,
        location_label: draft.spot?.name ?? "Other",
        memo: rng() < 0.15 ? MEMOS[Math.floor(rng() * MEMOS.length)] : null,
        tag_id: "nfc_pc",
        wifi_ssid: draft.wifiSsid,
        latitude: draft.latitude,
        longitude: draft.longitude,
        ...weather,
        day_type: getDayType(draft.start, settings.day_boundary_hour),
        univ_period: getUnivPeriod(draft.start, settings.univ_periods),
        needs_review: draft.needsReview ?? false,
        start_event_id: null,
        stop_event_id: null,
        started_at: startIso,
        ended_at: end.toISOString(),
        duration_sec: draft.durationMin * 60,
        created_at: startIso,
      });
    });
  }

  return { settings, categories, spots, sessions };
}
