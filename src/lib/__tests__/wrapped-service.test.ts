import { describe, expect, it } from "vitest";
import type { SanitizedSessionRow } from "../dashboard-service";
import { DEFAULT_APP_SETTINGS } from "../study-service";
import { buildWrappedSummary } from "../wrapped-service";

function makeSession(overrides: Partial<SanitizedSessionRow> & Pick<SanitizedSessionRow, "id" | "started_at" | "duration_sec">): SanitizedSessionRow {
  const startMs = new Date(overrides.started_at).getTime();
  return {
    category_id: "c1",
    location_label: "Home",
    weather_code: 0,
    temperature_c: 15,
    pressure_hpa: 1012,
    pressure_diff_3h: 0,
    pressure_diff_6h: 0,
    day_type: "weekday",
    univ_period: null,
    ended_at: new Date(startMs + (overrides.duration_sec ?? 0) * 1000).toISOString(),
    ...overrides,
  };
}

describe("buildWrappedSummary", () => {
  it("computes year totals, top categories, peaks, streak, persona, spots, and weather trivia", () => {
    const now = new Date("2026-12-25T02:00:00.000Z"); // 2026-12-25 11:00 JST
    const categories = [
      { id: "c1", name: "研究", color: "#8b5cf6" },
      { id: "c2", name: "英語", color: "#10b981" },
    ];

    const sessions: SanitizedSessionRow[] = [
      // 2026-03-10 22:00–24:00 JST (2h, night_owl) rainy + low pressure
      makeSession({
        id: "s1",
        category_id: "c1",
        location_label: "研究室",
        weather_code: 61,
        pressure_hpa: 1000,
        started_at: "2026-03-10T13:00:00.000Z",
        duration_sec: 7200,
      }),
      // 2026-03-11 23:00–00:30 JST (1.5h, logical date 2026-03-11)
      makeSession({
        id: "s2",
        category_id: "c1",
        location_label: "研究室",
        started_at: "2026-03-11T14:00:00.000Z",
        duration_sec: 5400,
      }),
      // 2026-03-12 22:30–23:30 JST (1h)
      makeSession({
        id: "s3",
        category_id: "c2",
        location_label: "カフェ",
        started_at: "2026-03-12T13:30:00.000Z",
        duration_sec: 3600,
      }),
      // 2026-11-05 22:00–25:00 JST (3h, longest session & peak day)
      makeSession({
        id: "s4",
        category_id: "c1",
        location_label: "Home",
        started_at: "2026-11-05T13:00:00.000Z",
        duration_sec: 10800,
      }),
      // Previous year session should be excluded
      makeSession({
        id: "prev-year",
        started_at: "2025-12-30T10:00:00.000Z",
        duration_sec: 3600,
      }),
    ];

    const wrapped = buildWrappedSummary({
      sessions,
      categories,
      settings: { ...DEFAULT_APP_SETTINGS, streak_min_minutes: 30 },
      year: 2026,
      now,
    });

    expect(wrapped.year).toBe(2026);
    expect(wrapped.total_sec).toBe(27000);
    expect(wrapped.total_sessions).toBe(4);
    expect(wrapped.active_days).toBe(4);
    expect(wrapped.first_session_date).toBe("2026-03-10");
    expect(wrapped.top_categories[0]).toMatchObject({
      category_id: "c1",
      name: "研究",
      total_sec: 23400,
    });
    expect(wrapped.peak_month).toEqual({ month: 3, label: "3月", total_sec: 16200 });
    expect(wrapped.peak_day).toEqual({ date: "2026-11-05", total_sec: 10800, session_count: 1 });
    expect(wrapped.longest_session).toEqual({
      date: "2026-11-05",
      duration_sec: 10800,
      category_name: "研究",
      category_color: "#8b5cf6",
    });
    expect(wrapped.streak).toEqual({
      longest_streak_days: 3,
      longest_streak_start: "2026-03-10",
      longest_streak_end: "2026-03-12",
      streak_min_minutes: 30,
    });
    expect(wrapped.time_persona.key).toBe("night_owl");
    expect(wrapped.top_spots[0]).toMatchObject({ label: "研究室", total_sec: 12600 });
    expect(wrapped.weather_trivia).toEqual({
      rainy_sessions: 1,
      rainy_sec: 7200,
      low_pressure_sessions: 1,
      low_pressure_sec: 7200,
    });
  });

  it("returns safe empty summary when no sessions exist in the year", () => {
    const wrapped = buildWrappedSummary({
      sessions: [],
      categories: [],
      settings: DEFAULT_APP_SETTINGS,
      year: 2026,
      now: new Date("2026-12-25T02:00:00.000Z"),
    });

    expect(wrapped.total_sec).toBe(0);
    expect(wrapped.total_sessions).toBe(0);
    expect(wrapped.active_days).toBe(0);
    expect(wrapped.peak_month).toBeNull();
    expect(wrapped.peak_day).toBeNull();
    expect(wrapped.longest_session).toBeNull();
    expect(wrapped.time_persona.key).toBe("all_rounder");
    expect(wrapped.monthly_totals).toHaveLength(12);
    expect(wrapped.hourly_distribution).toHaveLength(24);
  });
});
