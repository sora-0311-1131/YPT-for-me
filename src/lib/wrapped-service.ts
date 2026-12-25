import type { SupabaseClient } from "@supabase/supabase-js";
import {
  calculateLongestStreak,
  getPressureBand,
  type CategoryAnalyticsItem,
  type HourlyDistributionItem,
} from "./analytics-service";
import {
  fetchSanitizedSessionsInRange,
  type SanitizedSessionRow,
} from "./dashboard-service";
import { getAppSettings } from "./study-service";
import {
  getJstParts,
  getLogicalDateJst,
  getLogicalDayBoundsUtc,
  getOverlapSeconds,
} from "./time";
import type { AppSettingsRow, CategoryRow } from "./types";
import { getWeatherCategory } from "./weather";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MAX_HEATMAP_SPAN_MS = 48 * 60 * 60 * 1000;

export type TimePersonaKey =
  | "early_bird"
  | "daytime"
  | "evening"
  | "night_owl"
  | "all_rounder";

export interface WrappedResponse {
  year: number;
  total_sec: number;
  total_sessions: number;
  active_days: number;
  elapsed_days_in_year: number;
  daily_avg_sec: number;
  avg_session_sec: number;
  first_session_date: string | null;
  top_categories: CategoryAnalyticsItem[];
  monthly_totals: Array<{
    month: number;
    label: string;
    total_sec: number;
    session_count: number;
  }>;
  peak_month: { month: number; label: string; total_sec: number } | null;
  peak_day: { date: string; total_sec: number; session_count: number } | null;
  longest_session: {
    date: string;
    duration_sec: number;
    category_name: string;
    category_color: string;
  } | null;
  streak: {
    longest_streak_days: number;
    longest_streak_start: string | null;
    longest_streak_end: string | null;
    streak_min_minutes: number;
  };
  hourly_distribution: HourlyDistributionItem[];
  peak_hour: number | null;
  peak_weekday: number | null;
  time_persona: {
    key: TimePersonaKey;
    title: string;
    subtitle: string;
    description: string;
  };
  top_spots: Array<{
    label: string;
    total_sec: number;
    session_count: number;
    percentage: number;
  }>;
  weather_trivia: {
    rainy_sessions: number;
    rainy_sec: number;
    low_pressure_sessions: number;
    low_pressure_sec: number;
  };
}

const PERSONA_INFO: Record<
  TimePersonaKey,
  { title: string; subtitle: string; description: string }
> = {
  early_bird: {
    title: "朝活マスター",
    subtitle: "5:00–10:59 が主戦場",
    description: "澄んだ朝の空気の中で最も集中力を発揮するタイプです。",
  },
  daytime: {
    title: "日中集中型",
    subtitle: "11:00–16:59 が主戦場",
    description: "太陽が高い時間帯に安定して学習を積み上げる王道スタイルです。",
  },
  evening: {
    title: "夕方〜夜の追い込み型",
    subtitle: "17:00–21:59 が主戦場",
    description: "一日の後半にエンジンがかかり、グッと集中が深まるタイプです。",
  },
  night_owl: {
    title: "深夜の静寂タイプ",
    subtitle: "22:00–4:59 が主戦場",
    description: "周りが静まり返った夜にこそ、最高のゾーンに入る夜型スナイパーです。",
  },
  all_rounder: {
    title: "オールラウンダー",
    subtitle: "時間帯を問わず集中",
    description: "朝でも夜でもスキマを見つけて学習を積み上げられる柔軟なスタイルです。",
  },
};

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function getElapsedDaysInYear(year: number, todayLogicalDate: string): number {
  const daysInYear = isLeapYear(year) ? 366 : 365;
  const todayYear = Number(todayLogicalDate.slice(0, 4));
  if (todayYear > year) return daysInYear;
  if (todayYear < year) return 0;

  const [, m, d] = todayLogicalDate.split("-").map(Number);
  const startUtc = Date.UTC(year, 0, 1);
  const currentUtc = Date.UTC(year, m - 1, d);
  return Math.floor((currentUtc - startUtc) / 86_400_000) + 1;
}

function classifyTimePersona(hourlyTotals: number[]): TimePersonaKey {
  const total = hourlyTotals.reduce((a, b) => a + b, 0);
  if (total <= 0) return "all_rounder";

  let earlyBird = 0; // 5..10
  let daytime = 0; // 11..16
  let evening = 0; // 17..21
  let nightOwl = 0; // 22..23, 0..4

  for (let h = 0; h < 24; h += 1) {
    const sec = hourlyTotals[h];
    if (h >= 5 && h <= 10) earlyBird += sec;
    else if (h >= 11 && h <= 16) daytime += sec;
    else if (h >= 17 && h <= 21) evening += sec;
    else nightOwl += sec;
  }

  const candidates: Array<{ key: TimePersonaKey; sec: number }> = [
    { key: "early_bird", sec: earlyBird },
    { key: "daytime", sec: daytime },
    { key: "evening", sec: evening },
    { key: "night_owl", sec: nightOwl },
  ];
  candidates.sort((a, b) => b.sec - a.sec);

  if (candidates[0].sec / total < 0.3) {
    return "all_rounder";
  }
  return candidates[0].key;
}

export function buildWrappedSummary(params: {
  sessions: SanitizedSessionRow[];
  categories?: Array<Pick<CategoryRow, "id" | "name" | "color">>;
  settings: AppSettingsRow;
  year: number;
  now: Date;
}): WrappedResponse {
  const { sessions, categories = [], settings, year, now } = params;
  const yearPrefix = `${year}-`;
  const todayLogicalDate = getLogicalDateJst(now, settings.day_boundary_hour);

  const catMap = new Map<string, { name: string; color: string }>();
  for (const c of categories) {
    catMap.set(c.id, { name: c.name, color: c.color });
  }

  const monthlyAgg = Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    label: `${idx + 1}月`,
    total_sec: 0,
    session_count: 0,
  }));

  const dailyAgg = new Map<string, { total_sec: number; session_count: number }>();
  const dailyMinutes = new Map<string, number>();
  const categoryAgg = new Map<string, { total_sec: number; session_count: number }>();
  const spotAgg = new Map<string, { total_sec: number; session_count: number }>();
  const hourlyTotals = Array<number>(24).fill(0);
  const weekdayTotals = Array<number>(7).fill(0);

  let totalSec = 0;
  let totalSessions = 0;
  let firstSessionDate: string | null = null;
  let longestSession: WrappedResponse["longest_session"] = null;
  let rainySessions = 0;
  let rainySec = 0;
  let lowPressureSessions = 0;
  let lowPressureSec = 0;

  for (const row of sessions) {
    if (row.ended_at === null || row.duration_sec === null || row.duration_sec <= 0) {
      continue;
    }

    const startDate = new Date(row.started_at);
    const logicalDate = getLogicalDateJst(startDate, settings.day_boundary_hour);
    if (!logicalDate.startsWith(yearPrefix)) {
      continue;
    }

    totalSec += row.duration_sec;
    totalSessions += 1;

    if (!firstSessionDate || logicalDate < firstSessionDate) {
      firstSessionDate = logicalDate;
    }

    const monthIndex = Number(logicalDate.slice(5, 7)) - 1;
    if (monthIndex >= 0 && monthIndex < 12) {
      monthlyAgg[monthIndex].total_sec += row.duration_sec;
      monthlyAgg[monthIndex].session_count += 1;
    }

    const dayEntry = dailyAgg.get(logicalDate) ?? { total_sec: 0, session_count: 0 };
    dayEntry.total_sec += row.duration_sec;
    dayEntry.session_count += 1;
    dailyAgg.set(logicalDate, dayEntry);

    dailyMinutes.set(
      logicalDate,
      (dailyMinutes.get(logicalDate) ?? 0) + row.duration_sec / 60
    );

    const catEntry = categoryAgg.get(row.category_id) ?? { total_sec: 0, session_count: 0 };
    catEntry.total_sec += row.duration_sec;
    catEntry.session_count += 1;
    categoryAgg.set(row.category_id, catEntry);

    const catInfo = catMap.get(row.category_id) ?? { name: "Unknown", color: "#6B7280" };
    if (!longestSession || row.duration_sec > longestSession.duration_sec) {
      longestSession = {
        date: logicalDate,
        duration_sec: row.duration_sec,
        category_name: catInfo.name,
        category_color: catInfo.color,
      };
    }

    const spotName = row.location_label || "Other";
    const spotEntry = spotAgg.get(spotName) ?? { total_sec: 0, session_count: 0 };
    spotEntry.total_sec += row.duration_sec;
    spotEntry.session_count += 1;
    spotAgg.set(spotName, spotEntry);

    if (getWeatherCategory(row.weather_code) === "rainy") {
      rainySessions += 1;
      rainySec += row.duration_sec;
    }
    if (getPressureBand(row.pressure_hpa) === "low") {
      lowPressureSessions += 1;
      lowPressureSec += row.duration_sec;
    }

    // Hourly & weekday distribution using JST overlap
    const startMs = startDate.getTime();
    const rawEndMs = new Date(row.ended_at).getTime();
    const endMs = Math.min(rawEndMs, startMs + MAX_HEATMAP_SPAN_MS);
    if (endMs > startMs) {
      const firstHourBucketUtcMs =
        Math.floor((startMs + JST_OFFSET_MS) / 3_600_000) * 3_600_000 - JST_OFFSET_MS;
      for (let slotStart = firstHourBucketUtcMs; slotStart < endMs; slotStart += 3_600_000) {
        const slotEnd = slotStart + 3_600_000;
        const overlap = getOverlapSeconds(startMs, endMs, slotStart, slotEnd);
        if (overlap > 0) {
          const { dayOfWeek, hour } = getJstParts(new Date(slotStart));
          hourlyTotals[hour] += overlap;
          weekdayTotals[dayOfWeek] += overlap;
        }
      }
    }
  }

  const activeDays = dailyAgg.size;
  const elapsedDaysInYear = getElapsedDaysInYear(year, todayLogicalDate);

  const topCategories: CategoryAnalyticsItem[] = Array.from(categoryAgg.entries())
    .map(([category_id, val]) => {
      const cat = catMap.get(category_id) ?? { name: "Unknown", color: "#6B7280" };
      const percentage = totalSec > 0 ? Math.round((val.total_sec / totalSec) * 1000) / 10 : 0;
      return {
        category_id,
        name: cat.name,
        color: cat.color,
        total_sec: val.total_sec,
        session_count: val.session_count,
        percentage,
      };
    })
    .sort((a, b) => b.total_sec - a.total_sec)
    .slice(0, 5);

  let peakMonth: WrappedResponse["peak_month"] = null;
  for (const m of monthlyAgg) {
    if (m.total_sec > 0 && (!peakMonth || m.total_sec > peakMonth.total_sec)) {
      peakMonth = { month: m.month, label: m.label, total_sec: m.total_sec };
    }
  }

  let peakDay: WrappedResponse["peak_day"] = null;
  for (const [date, val] of dailyAgg.entries()) {
    if (val.total_sec > 0 && (!peakDay || val.total_sec > peakDay.total_sec)) {
      peakDay = { date, total_sec: val.total_sec, session_count: val.session_count };
    }
  }

  const longestStreak = calculateLongestStreak(dailyMinutes, settings.streak_min_minutes);

  let peakHour: number | null = null;
  let maxHourSec = 0;
  for (let h = 0; h < 24; h += 1) {
    if (hourlyTotals[h] > maxHourSec) {
      maxHourSec = hourlyTotals[h];
      peakHour = h;
    }
  }

  let peakWeekday: number | null = null;
  let maxWeekdaySec = 0;
  for (let d = 0; d < 7; d += 1) {
    if (weekdayTotals[d] > maxWeekdaySec) {
      maxWeekdaySec = weekdayTotals[d];
      peakWeekday = d;
    }
  }

  const personaKey = classifyTimePersona(hourlyTotals);
  const topSpots = Array.from(spotAgg.entries())
    .map(([label, val]) => ({
      label,
      total_sec: val.total_sec,
      session_count: val.session_count,
      percentage: totalSec > 0 ? Math.round((val.total_sec / totalSec) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total_sec - a.total_sec)
    .slice(0, 3);

  return {
    year,
    total_sec: totalSec,
    total_sessions: totalSessions,
    active_days: activeDays,
    elapsed_days_in_year: elapsedDaysInYear,
    daily_avg_sec: activeDays > 0 ? Math.round(totalSec / activeDays) : 0,
    avg_session_sec: totalSessions > 0 ? Math.round(totalSec / totalSessions) : 0,
    first_session_date: firstSessionDate,
    top_categories: topCategories,
    monthly_totals: monthlyAgg,
    peak_month: peakMonth,
    peak_day: peakDay,
    longest_session: longestSession,
    streak: {
      longest_streak_days: longestStreak.days,
      longest_streak_start: longestStreak.start,
      longest_streak_end: longestStreak.end,
      streak_min_minutes: settings.streak_min_minutes,
    },
    hourly_distribution: hourlyTotals.map((total_sec, hour) => ({ hour, total_sec })),
    peak_hour: peakHour,
    peak_weekday: peakWeekday,
    time_persona: {
      key: personaKey,
      ...PERSONA_INFO[personaKey],
    },
    top_spots: topSpots,
    weather_trivia: {
      rainy_sessions: rainySessions,
      rainy_sec: rainySec,
      low_pressure_sessions: lowPressureSessions,
      low_pressure_sec: lowPressureSec,
    },
  };
}

export async function getWrappedData(
  supabase: SupabaseClient,
  year?: number,
  now: Date = new Date()
): Promise<WrappedResponse> {
  const settings = await getAppSettings(supabase);
  const targetYear =
    year ?? Number(getLogicalDateJst(now, settings.day_boundary_hour).slice(0, 4));
  const { startIso } = getLogicalDayBoundsUtc(`${targetYear}-01-01`, settings.day_boundary_hour);
  const { startIso: endIso } = getLogicalDayBoundsUtc(
    `${targetYear + 1}-01-01`,
    settings.day_boundary_hour
  );

  const [sessions, categoriesRes] = await Promise.all([
    fetchSanitizedSessionsInRange(supabase, startIso, endIso),
    supabase.from("categories").select("id, name, color"),
  ]);

  if (categoriesRes.error) {
    throw new Error("Failed to load categories for wrapped summary.");
  }

  const categories = (categoriesRes.data ?? []) as Array<
    Pick<CategoryRow, "id" | "name" | "color">
  >;

  return buildWrappedSummary({
    sessions,
    categories,
    settings,
    year: targetYear,
    now,
  });
}
