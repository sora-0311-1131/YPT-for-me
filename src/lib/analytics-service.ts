import type { SupabaseClient } from "@supabase/supabase-js";
import {
  fetchSanitizedSessionsInRange,
  type SanitizedSessionRow,
} from "./dashboard-service";
import { getAppSettings } from "./study-service";
import {
  addDaysToYmd,
  calculateStreak,
  getDayTypeForLogicalDate,
  getJstParts,
  getLogicalDateJst,
  getLogicalDayBoundsUtc,
  getOverlapSeconds,
} from "./time";
import type { AppSettingsRow, CategoryRow } from "./types";
import { getWeatherCategory, type WeatherCategory } from "./weather";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const CALENDAR_DAYS = 365;
const WEEKLY_BUCKETS = 12;
const MONTHLY_BUCKETS = 12;
const MAX_HEATMAP_SPAN_MS = 48 * 60 * 60 * 1000;

const JP_WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"] as const;

export type PressureBand = "low" | "normal" | "high" | "unknown";
export type PressureTrend = "rapid_drop" | "dropping" | "stable" | "rising" | "unknown";

export interface CalendarDayItem {
  date: string;
  total_sec: number;
  session_count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface WeekdayHourCell {
  /** 0 (Sun) .. 6 (Sat) in JST */
  weekday: number;
  /** 0 .. 23 in JST */
  hour: number;
  total_sec: number;
}

export interface PeriodBreakdownItem {
  key: string;
  label: string;
  total_sec: number;
  session_count: number;
}

export interface GroupStatsItem<T extends string = string> {
  key: T;
  label: string;
  total_sec: number;
  session_count: number;
  avg_sec: number;
}

export interface CategoryAnalyticsItem {
  category_id: string;
  name: string;
  color: string;
  total_sec: number;
  session_count: number;
  percentage: number;
}

export interface TimeSeriesSegment {
  category_id: string;
  name: string;
  color: string;
  total_sec: number;
}

export interface TimeSeriesBucket {
  key: string;
  label: string;
  sublabel: string;
  total_sec: number;
  session_count: number;
  segments: TimeSeriesSegment[];
}

export interface HourlyDistributionItem {
  hour: number;
  total_sec: number;
}

export interface AnalyticsStreakSummary {
  current_streak_days: number;
  longest_streak_days: number;
  longest_streak_start: string | null;
  longest_streak_end: string | null;
  streak_min_minutes: number;
}

export interface AnalyticsPeriodKpi {
  active_days: number;
  daily_avg_sec: number;
  active_day_avg_sec: number;
  avg_session_sec: number;
  best_day: { date: string; total_sec: number } | null;
}

export interface PublicAnalyticsResponse {
  days: number;
  today_logical_date: string;
  total_sec: number;
  total_sessions: number;
  kpi: AnalyticsPeriodKpi;
  streak: AnalyticsStreakSummary;
  categories: CategoryAnalyticsItem[];
  time_series: {
    daily: TimeSeriesBucket[];
    weekly: TimeSeriesBucket[];
    monthly: TimeSeriesBucket[];
  };
  hourly_distribution: HourlyDistributionItem[];
  calendar: CalendarDayItem[];
  weekday_hour_heatmap: WeekdayHourCell[];
  univ_periods: PeriodBreakdownItem[];
  spots: GroupStatsItem[];
  weather: Array<GroupStatsItem<WeatherCategory>>;
  pressure: Array<GroupStatsItem<PressureBand>>;
  pressure_trend: Array<GroupStatsItem<PressureTrend>>;
}

export function getPressureBand(pressureHpa: number | null | undefined): PressureBand {
  if (typeof pressureHpa !== "number" || !Number.isFinite(pressureHpa)) {
    return "unknown";
  }
  if (pressureHpa < 1005) return "low";
  if (pressureHpa <= 1015) return "normal";
  return "high";
}

/**
 * Classifies barometric pressure change using 6h delta (falling back to 3h delta).
 */
export function getPressureTrend(
  pressureDiff6h: number | null | undefined,
  pressureDiff3h?: number | null | undefined
): PressureTrend {
  const diff =
    typeof pressureDiff6h === "number" && Number.isFinite(pressureDiff6h)
      ? pressureDiff6h
      : typeof pressureDiff3h === "number" && Number.isFinite(pressureDiff3h)
        ? pressureDiff3h
        : null;
  if (diff === null) return "unknown";
  if (diff <= -3) return "rapid_drop";
  if (diff <= -1) return "dropping";
  if (diff < 1) return "stable";
  return "rising";
}

function getCalendarLevel(totalSec: number, goalSec: number): 0 | 1 | 2 | 3 | 4 {
  if (totalSec <= 0) return 0;
  const ratio = totalSec / Math.max(60, goalSec);
  if (ratio < 0.25) return 1;
  if (ratio < 0.5) return 2;
  if (ratio < 0.9) return 3;
  return 4;
}

/**
 * Finds the longest consecutive run of logical dates meeting `streakMinMinutes`.
 */
export function calculateLongestStreak(
  dailyMinutes: Map<string, number>,
  streakMinMinutes: number
): { days: number; start: string | null; end: string | null } {
  const metDates = Array.from(dailyMinutes.entries())
    .filter(([, min]) => min >= streakMinMinutes)
    .map(([date]) => date)
    .sort();

  if (metDates.length === 0) {
    return { days: 0, start: null, end: null };
  }

  let bestDays = 1;
  let bestStart = metDates[0];
  let bestEnd = metDates[0];

  let curDays = 1;
  let curStart = metDates[0];

  for (let i = 1; i < metDates.length; i += 1) {
    const prev = metDates[i - 1];
    const curr = metDates[i];
    if (addDaysToYmd(prev, 1) === curr) {
      curDays += 1;
      if (curDays > bestDays) {
        bestDays = curDays;
        bestStart = curStart;
        bestEnd = curr;
      }
    } else {
      curDays = 1;
      curStart = curr;
    }
  }

  return { days: bestDays, start: bestStart, end: bestEnd };
}

function getMondayOfLogicalDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const offset = (dow + 6) % 7; // Mon=0..Sun=6
  return addDaysToYmd(ymd, -offset);
}

function formatMonthDayShort(ymd: string): string {
  const [, m, d] = ymd.split("-").map(Number);
  return `${m}/${d}`;
}

function getWeekdayLabelForYmd(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return JP_WEEKDAY_LABELS[dow];
}

function shiftYearMonth(year: number, month: number, deltaMonths: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + deltaMonths;
  return {
    year: Math.floor(total / 12),
    month: (total % 12) + 1,
  };
}

function formatYearMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

const WEATHER_LABELS: Record<WeatherCategory, string> = {
  sunny: "晴れ",
  cloudy: "曇り",
  rainy: "雨",
  snowy: "雪",
  unknown: "データなし",
};

const PRESSURE_LABELS: Record<PressureBand, string> = {
  low: "低気圧 (<1005 hPa)",
  normal: "通常 (1005–1015 hPa)",
  high: "高気圧 (>1015 hPa)",
  unknown: "データなし",
};

const PRESSURE_TREND_LABELS: Record<PressureTrend, string> = {
  rapid_drop: "急降下 (≤ -3 hPa)",
  dropping: "やや低下 (-3〜-1 hPa)",
  stable: "安定 (-1〜+1 hPa)",
  rising: "上昇 (≥ +1 hPa)",
  unknown: "データなし",
};

interface MutableBucket {
  key: string;
  label: string;
  sublabel: string;
  total_sec: number;
  session_count: number;
  categoryTotals: Map<string, number>;
}

function createMutableBucket(key: string, label: string, sublabel: string): MutableBucket {
  return {
    key,
    label,
    sublabel,
    total_sec: 0,
    session_count: 0,
    categoryTotals: new Map<string, number>(),
  };
}

function finalizeBuckets(
  buckets: Map<string, MutableBucket>,
  catMap: Map<string, { name: string; color: string }>
): TimeSeriesBucket[] {
  return Array.from(buckets.values()).map((bucket) => {
    const segments: TimeSeriesSegment[] = Array.from(bucket.categoryTotals.entries())
      .filter(([, sec]) => sec > 0)
      .map(([category_id, total_sec]) => {
        const cat = catMap.get(category_id) ?? { name: "Unknown", color: "#6B7280" };
        return {
          category_id,
          name: cat.name,
          color: cat.color,
          total_sec,
        };
      })
      .sort((a, b) => b.total_sec - a.total_sec);

    return {
      key: bucket.key,
      label: bucket.label,
      sublabel: bucket.sublabel,
      total_sec: bucket.total_sec,
      session_count: bucket.session_count,
      segments,
    };
  });
}

export function buildAnalyticsSummary(params: {
  sessions: SanitizedSessionRow[];
  streakSessions?: Array<Pick<SanitizedSessionRow, "started_at" | "ended_at" | "duration_sec">>;
  categories?: Array<Pick<CategoryRow, "id" | "name" | "color">>;
  settings: AppSettingsRow;
  days: number;
  now: Date;
}): PublicAnalyticsResponse {
  const { sessions, streakSessions, categories = [], settings, days, now } = params;
  const todayLogicalDate = getLogicalDateJst(now, settings.day_boundary_hour);
  const calendarStartDate = addDaysToYmd(todayLogicalDate, -(CALENDAR_DAYS - 1));
  const periodStartDate = addDaysToYmd(todayLogicalDate, -(days - 1));

  const catMap = new Map<string, { name: string; color: string }>();
  for (const c of categories) {
    catMap.set(c.id, { name: c.name, color: c.color });
  }

  // 1. Calendar (always last 365 logical days)
  const calendarAgg = new Map<string, { total_sec: number; session_count: number }>();
  for (let i = 0; i < CALENDAR_DAYS; i += 1) {
    calendarAgg.set(addDaysToYmd(calendarStartDate, i), { total_sec: 0, session_count: 0 });
  }

  // 2. Time series buckets
  const dailyBucketDays = Math.min(days, 30);
  const dailyStartDate = addDaysToYmd(todayLogicalDate, -(dailyBucketDays - 1));
  const dailyBuckets = new Map<string, MutableBucket>();
  for (let i = 0; i < dailyBucketDays; i += 1) {
    const d = addDaysToYmd(dailyStartDate, i);
    dailyBuckets.set(d, createMutableBucket(d, formatMonthDayShort(d), `${formatMonthDayShort(d)} (${getWeekdayLabelForYmd(d)})`));
  }

  const currentMonday = getMondayOfLogicalDate(todayLogicalDate);
  const weeklyBuckets = new Map<string, MutableBucket>();
  for (let i = WEEKLY_BUCKETS - 1; i >= 0; i -= 1) {
    const monday = addDaysToYmd(currentMonday, -i * 7);
    const sunday = addDaysToYmd(monday, 6);
    weeklyBuckets.set(
      monday,
      createMutableBucket(
        monday,
        `${formatMonthDayShort(monday)}~`,
        `${formatMonthDayShort(monday)}–${formatMonthDayShort(sunday)}`
      )
    );
  }

  const [todayYear, todayMonth] = todayLogicalDate.split("-").map(Number);
  const monthlyBuckets = new Map<string, MutableBucket>();
  for (let i = MONTHLY_BUCKETS - 1; i >= 0; i -= 1) {
    const { year, month } = shiftYearMonth(todayYear, todayMonth, -i);
    const ym = formatYearMonth(year, month);
    monthlyBuckets.set(ym, createMutableBucket(ym, `${month}月`, `${year}年${month}月`));
  }

  // 3. Period-filtered aggregations
  const heatmapMatrix = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const categoryAgg = new Map<string, { total_sec: number; session_count: number }>();
  const periodDailySec = new Map<string, number>();
  const allDailyMinutes = new Map<string, number>();

  const periodAgg = new Map<string, { label: string; total_sec: number; session_count: number }>();
  for (const p of settings.univ_periods) {
    periodAgg.set(p.key, { label: p.label, total_sec: 0, session_count: 0 });
  }

  const spotAgg = new Map<string, { total_sec: number; session_count: number }>();
  const weatherAgg = new Map<WeatherCategory, { total_sec: number; session_count: number }>([
    ["sunny", { total_sec: 0, session_count: 0 }],
    ["cloudy", { total_sec: 0, session_count: 0 }],
    ["rainy", { total_sec: 0, session_count: 0 }],
    ["snowy", { total_sec: 0, session_count: 0 }],
    ["unknown", { total_sec: 0, session_count: 0 }],
  ]);
  const pressureAgg = new Map<PressureBand, { total_sec: number; session_count: number }>([
    ["low", { total_sec: 0, session_count: 0 }],
    ["normal", { total_sec: 0, session_count: 0 }],
    ["high", { total_sec: 0, session_count: 0 }],
    ["unknown", { total_sec: 0, session_count: 0 }],
  ]);
  const pressureTrendAgg = new Map<PressureTrend, { total_sec: number; session_count: number }>([
    ["rapid_drop", { total_sec: 0, session_count: 0 }],
    ["dropping", { total_sec: 0, session_count: 0 }],
    ["stable", { total_sec: 0, session_count: 0 }],
    ["rising", { total_sec: 0, session_count: 0 }],
    ["unknown", { total_sec: 0, session_count: 0 }],
  ]);

  let totalSec = 0;
  let totalSessions = 0;

  for (const row of sessions) {
    if (row.ended_at === null || row.duration_sec === null || row.duration_sec <= 0) {
      continue;
    }

    const startDate = new Date(row.started_at);
    const logicalDate = getLogicalDateJst(startDate, settings.day_boundary_hour);

    if (!streakSessions) {
      allDailyMinutes.set(
        logicalDate,
        (allDailyMinutes.get(logicalDate) ?? 0) + row.duration_sec / 60
      );
    }

    const calBucket = calendarAgg.get(logicalDate);
    if (calBucket) {
      calBucket.total_sec += row.duration_sec;
      calBucket.session_count += 1;
    }

    // Time series buckets (always populated across their own windows)
    const dBucket = dailyBuckets.get(logicalDate);
    if (dBucket) {
      dBucket.total_sec += row.duration_sec;
      dBucket.session_count += 1;
      dBucket.categoryTotals.set(
        row.category_id,
        (dBucket.categoryTotals.get(row.category_id) ?? 0) + row.duration_sec
      );
    }

    const wKey = getMondayOfLogicalDate(logicalDate);
    const wBucketSeries = weeklyBuckets.get(wKey);
    if (wBucketSeries) {
      wBucketSeries.total_sec += row.duration_sec;
      wBucketSeries.session_count += 1;
      wBucketSeries.categoryTotals.set(
        row.category_id,
        (wBucketSeries.categoryTotals.get(row.category_id) ?? 0) + row.duration_sec
      );
    }

    const mKey = logicalDate.slice(0, 7);
    const mBucket = monthlyBuckets.get(mKey);
    if (mBucket) {
      mBucket.total_sec += row.duration_sec;
      mBucket.session_count += 1;
      mBucket.categoryTotals.set(
        row.category_id,
        (mBucket.categoryTotals.get(row.category_id) ?? 0) + row.duration_sec
      );
    }

    if (logicalDate < periodStartDate || logicalDate > todayLogicalDate) {
      continue;
    }

    totalSec += row.duration_sec;
    totalSessions += 1;
    periodDailySec.set(logicalDate, (periodDailySec.get(logicalDate) ?? 0) + row.duration_sec);

    const cBucket = categoryAgg.get(row.category_id) ?? { total_sec: 0, session_count: 0 };
    cBucket.total_sec += row.duration_sec;
    cBucket.session_count += 1;
    categoryAgg.set(row.category_id, cBucket);

    // Distribute session duration across JST weekday x hour slots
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
          heatmapMatrix[dayOfWeek][hour] += overlap;
        }
      }
    }

    // University period breakdown
    const pKey = row.univ_period ?? "unclassified";
    const existingPeriod = periodAgg.get(pKey);
    if (existingPeriod) {
      existingPeriod.total_sec += row.duration_sec;
      existingPeriod.session_count += 1;
    } else {
      periodAgg.set(pKey, {
        label: pKey === "unclassified" ? "時間割外" : pKey,
        total_sec: row.duration_sec,
        session_count: 1,
      });
    }

    // Spot breakdown
    const spotName = row.location_label || "Other";
    const sBucket = spotAgg.get(spotName) ?? { total_sec: 0, session_count: 0 };
    sBucket.total_sec += row.duration_sec;
    sBucket.session_count += 1;
    spotAgg.set(spotName, sBucket);

    // Weather breakdown
    const wCat = getWeatherCategory(row.weather_code);
    const wBucket = weatherAgg.get(wCat)!;
    wBucket.total_sec += row.duration_sec;
    wBucket.session_count += 1;

    // Pressure breakdown
    const pBand = getPressureBand(row.pressure_hpa);
    const pBucket = pressureAgg.get(pBand)!;
    pBucket.total_sec += row.duration_sec;
    pBucket.session_count += 1;

    // Pressure trend (6h / 3h delta) breakdown
    const pTrend = getPressureTrend(row.pressure_diff_6h, row.pressure_diff_3h);
    const ptBucket = pressureTrendAgg.get(pTrend)!;
    ptBucket.total_sec += row.duration_sec;
    ptBucket.session_count += 1;
  }

  // KPI calculations
  let activeDays = 0;
  let bestDay: { date: string; total_sec: number } | null = null;
  for (const [date, sec] of periodDailySec.entries()) {
    if (sec > 0) {
      activeDays += 1;
      if (!bestDay || sec > bestDay.total_sec) {
        bestDay = { date, total_sec: sec };
      }
    }
  }

  const kpi: AnalyticsPeriodKpi = {
    active_days: activeDays,
    daily_avg_sec: Math.round(totalSec / Math.max(1, days)),
    active_day_avg_sec: activeDays > 0 ? Math.round(totalSec / activeDays) : 0,
    avg_session_sec: totalSessions > 0 ? Math.round(totalSec / totalSessions) : 0,
    best_day: bestDay,
  };

  // Streak summary (computed across full history when streakSessions is provided)
  if (streakSessions) {
    for (const row of streakSessions) {
      if (row.ended_at === null || row.duration_sec === null || row.duration_sec <= 0) {
        continue;
      }
      const logicalDate = getLogicalDateJst(
        new Date(row.started_at),
        settings.day_boundary_hour
      );
      allDailyMinutes.set(
        logicalDate,
        (allDailyMinutes.get(logicalDate) ?? 0) + row.duration_sec / 60
      );
    }
  }
  const currentStreakDays = calculateStreak(
    allDailyMinutes,
    todayLogicalDate,
    settings.streak_min_minutes
  );
  const longestStreak = calculateLongestStreak(allDailyMinutes, settings.streak_min_minutes);
  const streak: AnalyticsStreakSummary = {
    current_streak_days: currentStreakDays,
    longest_streak_days: longestStreak.days,
    longest_streak_start: longestStreak.start,
    longest_streak_end: longestStreak.end,
    streak_min_minutes: settings.streak_min_minutes,
  };

  // Category analytics
  const categoryItems: CategoryAnalyticsItem[] = Array.from(categoryAgg.entries())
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
    .sort((a, b) => b.total_sec - a.total_sec);

  // Hourly distribution (sum across all weekdays)
  const hourly_distribution: HourlyDistributionItem[] = Array.from({ length: 24 }, (_, hour) => {
    let sec = 0;
    for (let weekday = 0; weekday < 7; weekday += 1) {
      sec += heatmapMatrix[weekday][hour];
    }
    return { hour, total_sec: sec };
  });

  const weekdayGoalSec = settings.daily_goal_weekday_min * 60;
  const weekendGoalSec = settings.daily_goal_weekend_min * 60;

  const calendar: CalendarDayItem[] = Array.from(calendarAgg.entries()).map(([date, agg]) => {
    const goalSec =
      getDayTypeForLogicalDate(date) === "weekday" ? weekdayGoalSec : weekendGoalSec;
    return {
      date,
      total_sec: agg.total_sec,
      session_count: agg.session_count,
      level: getCalendarLevel(agg.total_sec, goalSec),
    };
  });

  const weekday_hour_heatmap: WeekdayHourCell[] = [];
  for (let weekday = 0; weekday < 7; weekday += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      weekday_hour_heatmap.push({
        weekday,
        hour,
        total_sec: heatmapMatrix[weekday][hour],
      });
    }
  }

  const univ_periods: PeriodBreakdownItem[] = Array.from(periodAgg.entries()).map(
    ([key, val]) => ({
      key,
      label: val.label,
      total_sec: val.total_sec,
      session_count: val.session_count,
    })
  );

  const spots: GroupStatsItem[] = Array.from(spotAgg.entries())
    .map(([key, val]) => ({
      key,
      label: key,
      total_sec: val.total_sec,
      session_count: val.session_count,
      avg_sec: val.session_count > 0 ? Math.round(val.total_sec / val.session_count) : 0,
    }))
    .sort((a, b) => b.total_sec - a.total_sec);

  const weather: Array<GroupStatsItem<WeatherCategory>> = (
    ["sunny", "cloudy", "rainy", "snowy", "unknown"] as const
  ).map((key) => {
    const val = weatherAgg.get(key)!;
    return {
      key,
      label: WEATHER_LABELS[key],
      total_sec: val.total_sec,
      session_count: val.session_count,
      avg_sec: val.session_count > 0 ? Math.round(val.total_sec / val.session_count) : 0,
    };
  });

  const pressure: Array<GroupStatsItem<PressureBand>> = (
    ["low", "normal", "high", "unknown"] as const
  ).map((key) => {
    const val = pressureAgg.get(key)!;
    return {
      key,
      label: PRESSURE_LABELS[key],
      total_sec: val.total_sec,
      session_count: val.session_count,
      avg_sec: val.session_count > 0 ? Math.round(val.total_sec / val.session_count) : 0,
    };
  });

  const pressure_trend: Array<GroupStatsItem<PressureTrend>> = (
    ["rapid_drop", "dropping", "stable", "rising", "unknown"] as const
  ).map((key) => {
    const val = pressureTrendAgg.get(key)!;
    return {
      key,
      label: PRESSURE_TREND_LABELS[key],
      total_sec: val.total_sec,
      session_count: val.session_count,
      avg_sec: val.session_count > 0 ? Math.round(val.total_sec / val.session_count) : 0,
    };
  });

  return {
    days,
    today_logical_date: todayLogicalDate,
    total_sec: totalSec,
    total_sessions: totalSessions,
    kpi,
    streak,
    categories: categoryItems,
    time_series: {
      daily: finalizeBuckets(dailyBuckets, catMap),
      weekly: finalizeBuckets(weeklyBuckets, catMap),
      monthly: finalizeBuckets(monthlyBuckets, catMap),
    },
    hourly_distribution,
    calendar,
    weekday_hour_heatmap,
    univ_periods,
    spots,
    weather,
    pressure,
    pressure_trend,
  };
}

const STREAK_PAGE_SIZE = 500;

async function fetchAllCompletedSessionDurations(
  supabase: SupabaseClient
): Promise<Array<Pick<SanitizedSessionRow, "started_at" | "ended_at" | "duration_sec">>> {
  const all: Array<Pick<SanitizedSessionRow, "started_at" | "ended_at" | "duration_sec">> = [];
  let lastId: string | null = null;

  while (true) {
    let query = supabase
      .from("study_sessions")
      .select("id, started_at, ended_at, duration_sec")
      .not("ended_at", "is", null)
      .gt("duration_sec", 0)
      .order("id", { ascending: true })
      .limit(STREAK_PAGE_SIZE);

    if (lastId !== null) {
      query = query.gt("id", lastId);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error("Failed to load session durations for streaks.");
    }

    const batch = (data ?? []) as Array<
      Pick<SanitizedSessionRow, "id" | "started_at" | "ended_at" | "duration_sec">
    >;
    if (batch.length === 0) {
      break;
    }

    for (const row of batch) {
      all.push({
        started_at: row.started_at,
        ended_at: row.ended_at,
        duration_sec: row.duration_sec,
      });
    }
    lastId = batch[batch.length - 1].id;
    if (batch.length < STREAK_PAGE_SIZE) {
      break;
    }
  }

  return all;
}

export async function getPublicAnalyticsData(
  supabase: SupabaseClient,
  days = 90,
  now: Date = new Date()
): Promise<PublicAnalyticsResponse> {
  const settings = await getAppSettings(supabase);
  const todayLogicalDate = getLogicalDateJst(now, settings.day_boundary_hour);

  const calendarStartDate = addDaysToYmd(todayLogicalDate, -(CALENDAR_DAYS - 1));
  const periodStartDate = addDaysToYmd(todayLogicalDate, -(days - 1));
  const [todayYear, todayMonth] = todayLogicalDate.split("-").map(Number);
  const earliestMonth = shiftYearMonth(todayYear, todayMonth, -(MONTHLY_BUCKETS - 1));
  const monthlyStartDate = `${formatYearMonth(earliestMonth.year, earliestMonth.month)}-01`;

  const startDate = [calendarStartDate, periodStartDate, monthlyStartDate].sort()[0];
  const { startIso } = getLogicalDayBoundsUtc(startDate, settings.day_boundary_hour);

  const [sessions, streakSessions, categoriesRes] = await Promise.all([
    fetchSanitizedSessionsInRange(supabase, startIso),
    fetchAllCompletedSessionDurations(supabase),
    supabase.from("categories").select("id, name, color"),
  ]);

  if (categoriesRes.error) {
    throw new Error("Failed to load categories for analytics.");
  }

  const categories = (categoriesRes.data ?? []) as Array<
    Pick<CategoryRow, "id" | "name" | "color">
  >;

  return buildAnalyticsSummary({
    sessions,
    streakSessions,
    categories,
    settings,
    days,
    now,
  });
}
