import { describe, expect, it } from "vitest";
import {
  buildAnalyticsSummary,
  calculateLongestStreak,
  getPressureTrend,
} from "../analytics-service";
import type { SanitizedSessionRow } from "../dashboard-service";
import { DEFAULT_APP_SETTINGS } from "../study-service";

describe("analytics pressure trend", () => {
  it("classifies pressure deltas with 6h priority and 3h fallback", () => {
    expect(getPressureTrend(-4.2, -1.0)).toBe("rapid_drop");
    expect(getPressureTrend(-2.0, 0.5)).toBe("dropping");
    expect(getPressureTrend(0.3, -2.5)).toBe("stable");
    expect(getPressureTrend(1.5, 0.2)).toBe("rising");
    expect(getPressureTrend(null, -3.5)).toBe("rapid_drop");
    expect(getPressureTrend(null, null)).toBe("unknown");
  });

  it("aggregates pressure_trend buckets in buildAnalyticsSummary", () => {
    const now = new Date("2026-11-26T05:00:00.000Z");
    const sessions: SanitizedSessionRow[] = [
      {
        id: "s1",
        category_id: "c1",
        location_label: "Home",
        weather_code: 61,
        temperature_c: 15,
        pressure_hpa: 1003,
        pressure_diff_3h: -2.0,
        pressure_diff_6h: -4.1,
        day_type: "weekday",
        univ_period: "period_3",
        started_at: "2026-11-26T04:00:00.000Z",
        ended_at: "2026-11-26T04:30:00.000Z",
        duration_sec: 1800,
      },
      {
        id: "s2",
        category_id: "c1",
        location_label: "Home",
        weather_code: 0,
        temperature_c: 18,
        pressure_hpa: 1018,
        pressure_diff_3h: 0.2,
        pressure_diff_6h: 0.4,
        day_type: "weekday",
        univ_period: "period_4",
        started_at: "2026-11-26T04:35:00.000Z",
        ended_at: "2026-11-26T04:55:00.000Z",
        duration_sec: 1200,
      },
    ];

    const summary = buildAnalyticsSummary({
      sessions,
      settings: DEFAULT_APP_SETTINGS,
      days: 30,
      now,
    });

    const rapidDrop = summary.pressure_trend.find((b) => b.key === "rapid_drop");
    const stable = summary.pressure_trend.find((b) => b.key === "stable");
    expect(rapidDrop).toMatchObject({ total_sec: 1800, session_count: 1, avg_sec: 1800 });
    expect(stable).toMatchObject({ total_sec: 1200, session_count: 1, avg_sec: 1200 });
  });
});

describe("calculateLongestStreak", () => {
  it("finds the longest consecutive run meeting the threshold", () => {
    const map = new Map<string, number>([
      ["2026-11-01", 40],
      ["2026-11-02", 35],
      ["2026-11-03", 10], // below threshold
      ["2026-11-04", 30],
      ["2026-11-05", 50],
      ["2026-11-06", 60],
      ["2026-11-07", 45],
    ]);

    expect(calculateLongestStreak(map, 30)).toEqual({
      days: 4,
      start: "2026-11-04",
      end: "2026-11-07",
    });
    expect(calculateLongestStreak(new Map(), 30)).toEqual({
      days: 0,
      start: null,
      end: null,
    });
  });
});

describe("Studyplus-style analytics extensions", () => {
  it("aggregates category percentages, time series, KPIs, streaks, and hourly distribution", () => {
    // Now: 2026-11-26 18:00 JST (Thu)
    const now = new Date("2026-11-26T09:00:00.000Z");
    const categories = [
      { id: "c1", name: "数学", color: "#3b82f6" },
      { id: "c2", name: "英語", color: "#10b981" },
    ];
    const sessions: SanitizedSessionRow[] = [
      {
        id: "s1",
        category_id: "c1",
        location_label: "Home",
        weather_code: 0,
        temperature_c: 15,
        pressure_hpa: 1012,
        pressure_diff_3h: 0,
        pressure_diff_6h: 0,
        day_type: "weekday",
        univ_period: "after_school",
        // 2026-11-26 16:00–17:30 JST (5400s)
        started_at: "2026-11-26T07:00:00.000Z",
        ended_at: "2026-11-26T08:30:00.000Z",
        duration_sec: 5400,
      },
      {
        id: "s2",
        category_id: "c2",
        location_label: "大学図書館",
        weather_code: 0,
        temperature_c: 14,
        pressure_hpa: 1014,
        pressure_diff_3h: 0,
        pressure_diff_6h: 0,
        day_type: "weekday",
        univ_period: "period_3",
        // 2026-11-25 14:00–14:30 JST (1800s)
        started_at: "2026-11-25T05:00:00.000Z",
        ended_at: "2026-11-25T05:30:00.000Z",
        duration_sec: 1800,
      },
    ];

    const summary = buildAnalyticsSummary({
      sessions,
      categories,
      settings: { ...DEFAULT_APP_SETTINGS, streak_min_minutes: 30 },
      days: 30,
      now,
    });

    // Categories
    expect(summary.categories).toEqual([
      {
        category_id: "c1",
        name: "数学",
        color: "#3b82f6",
        total_sec: 5400,
        session_count: 1,
        percentage: 75,
      },
      {
        category_id: "c2",
        name: "英語",
        color: "#10b981",
        total_sec: 1800,
        session_count: 1,
        percentage: 25,
      },
    ]);

    // Time series lengths
    expect(summary.time_series.daily).toHaveLength(30);
    expect(summary.time_series.weekly).toHaveLength(12);
    expect(summary.time_series.monthly).toHaveLength(12);

    const todayBucket = summary.time_series.daily[29];
    expect(todayBucket.key).toBe("2026-11-26");
    expect(todayBucket.total_sec).toBe(5400);
    expect(todayBucket.segments[0]).toMatchObject({ category_id: "c1", name: "数学", total_sec: 5400 });

    const currentMonthBucket = summary.time_series.monthly[11];
    expect(currentMonthBucket.key).toBe("2026-11");
    expect(currentMonthBucket.total_sec).toBe(7200);

    // KPIs & streaks
    expect(summary.kpi.active_days).toBe(2);
    expect(summary.kpi.best_day).toEqual({ date: "2026-11-26", total_sec: 5400 });
    expect(summary.kpi.daily_avg_sec).toBe(Math.round(7200 / 30));
    expect(summary.kpi.active_day_avg_sec).toBe(3600);
    expect(summary.kpi.avg_session_sec).toBe(3600);
    expect(summary.streak.current_streak_days).toBe(2);
    expect(summary.streak.longest_streak_days).toBe(2);
    expect(summary.streak.longest_streak_start).toBe("2026-11-25");
    expect(summary.streak.longest_streak_end).toBe("2026-11-26");

    // Hourly distribution (16:00 -> 3600s, 17:00 -> 1800s, 14:00 -> 1800s)
    expect(summary.hourly_distribution).toHaveLength(24);
    expect(summary.hourly_distribution[14].total_sec).toBe(1800);
    expect(summary.hourly_distribution[16].total_sec).toBe(3600);
    expect(summary.hourly_distribution[17].total_sec).toBe(1800);

    // No private fields leaked
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("latitude");
    expect(serialized).not.toContain("longitude");
    expect(serialized).not.toContain("memo");
    expect(serialized).not.toContain("wifi_ssid");
  });

  it("computes current and longest streaks from streakSessions beyond 365 days", () => {
    const now = new Date("2026-12-25T05:00:00.000Z"); // 2026-12-25 14:00 JST
    // Only 1 recent session passed as `sessions`, but `streakSessions` holds a 4-day streak from 2 years ago
    const streakSessions = [
      // Historical 4-day streak in 2024
      {
        started_at: "2024-05-01T05:00:00.000Z",
        ended_at: "2024-05-01T06:00:00.000Z",
        duration_sec: 3600,
      },
      {
        started_at: "2024-05-02T05:00:00.000Z",
        ended_at: "2024-05-02T06:00:00.000Z",
        duration_sec: 3600,
      },
      {
        started_at: "2024-05-03T05:00:00.000Z",
        ended_at: "2024-05-03T06:00:00.000Z",
        duration_sec: 3600,
      },
      {
        started_at: "2024-05-04T05:00:00.000Z",
        ended_at: "2024-05-04T06:00:00.000Z",
        duration_sec: 3600,
      },
      // Current 2-day streak
      {
        started_at: "2026-12-24T05:00:00.000Z",
        ended_at: "2026-12-24T06:00:00.000Z",
        duration_sec: 3600,
      },
      {
        started_at: "2026-12-25T02:00:00.000Z",
        ended_at: "2026-12-25T03:00:00.000Z",
        duration_sec: 3600,
      },
    ];

    const summary = buildAnalyticsSummary({
      sessions: [],
      streakSessions,
      settings: { ...DEFAULT_APP_SETTINGS, streak_min_minutes: 30 },
      days: 30,
      now,
    });

    expect(summary.streak.current_streak_days).toBe(2);
    expect(summary.streak.longest_streak_days).toBe(4);
    expect(summary.streak.longest_streak_start).toBe("2024-05-01");
    expect(summary.streak.longest_streak_end).toBe("2024-05-04");
  });
});
