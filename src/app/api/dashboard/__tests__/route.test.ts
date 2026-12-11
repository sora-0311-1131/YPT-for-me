import { createFakeDb } from "@/lib/db/fake-db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildDashboardSummary, fetchSanitizedSessionsInRange } from "@/lib/dashboard-service";
import { DEFAULT_APP_SETTINGS } from "@/lib/study-service";

const mockGetPublicDashboardData = vi.fn();
vi.mock("@/lib/db/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/db/client")>("@/lib/db/client");
  return {
    ...actual,
    withUserTransaction: (fn: (tx: unknown, userId: string) => unknown) =>
      fn({ fake: true }, "user-1"),
  };
});

vi.mock("@/lib/dashboard-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dashboard-service")>(
    "@/lib/dashboard-service"
  );
  return {
    ...actual,
    getPublicDashboardData: (...args: unknown[]) => mockGetPublicDashboardData(...args),
  };
});

import { GET as getDashboard } from "../route";

describe("buildDashboardSummary", () => {
  const categories = [
    { id: "cat-1", name: "大学講義・課題", color: "#3B82F6", sort_order: 1, is_archived: false },
    { id: "cat-2", name: "個人開発・A4", color: "#10B981", sort_order: 2, is_archived: false },
  ];

  it("computes today/week totals, streak, daily goal, long-session warning, and strips all private coordinates", () => {
    // 2026-11-25 14:00 JST (Wednesday -> weekday goal = 180 min)
    const now = new Date("2026-11-25T05:00:00.000Z");

    const sessions = [
      // Yesterday (2026-11-24): 40 min -> meets 30 min streak threshold
      {
        id: "s-prev",
        category_id: "cat-1",
        location_label: "大学図書館",
        weather_code: 0,
        temperature_c: 14,
        pressure_hpa: 1015,
        pressure_diff_3h: null,
        pressure_diff_6h: null,
        day_type: "weekday" as const,
        univ_period: "period_2",
        started_at: "2026-11-24T02:00:00.000Z",
        ended_at: "2026-11-24T02:40:00.000Z",
        duration_sec: 2400,
      },
      // Today (2026-11-25): 60 min -> meets 30 min streak threshold (streak = 2)
      {
        id: "s-today",
        category_id: "cat-2",
        location_label: "Home",
        weather_code: 2,
        temperature_c: 15,
        pressure_hpa: 1012,
        pressure_diff_3h: null,
        pressure_diff_6h: null,
        day_type: "weekday" as const,
        univ_period: "period_1",
        started_at: "2026-11-25T00:00:00.000Z",
        ended_at: "2026-11-25T01:00:00.000Z",
        duration_sec: 3600,
      },
    ];

    // Active session running for 7 hours -> triggers long_session_warning (>= 360 min)
    const activeRow = {
      id: "s-active",
      category_id: "cat-1",
      location_label: "Home",
      weather_code: 0,
      temperature_c: 13,
      pressure_hpa: 1016,
      pressure_diff_3h: null,
      pressure_diff_6h: null,
      day_type: "weekday" as const,
      univ_period: "morning",
      started_at: "2026-11-24T22:00:00.000Z", // 7 hours before now
      ended_at: null,
      duration_sec: null,
    };

    const summary = buildDashboardSummary({
      sessions,
      activeRow,
      categories,
      settings: DEFAULT_APP_SETTINGS,
      now,
    });

    expect(summary.today.logical_date).toBe("2026-11-25");
    expect(summary.today.day_type).toBe("weekday");
    expect(summary.today.goal_min).toBe(180);
    expect(summary.today.completed_sec).toBe(3600);
    expect(summary.week.completed_sec).toBe(6000);
    expect(summary.streak_days).toBe(2);
    expect(summary.long_session_warning).toBe(true);
    expect(summary.locations).toEqual(["Home", "大学図書館"]);

    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("latitude");
    expect(serialized).not.toContain("longitude");
    expect(serialized).not.toContain("memo");
    expect(serialized).not.toContain("spot_id");
    expect(serialized).not.toContain("start_event_id");
  });

  it("filters recent_sessions by category_id, location, and logical date", () => {
    const now = new Date("2026-11-25T05:00:00.000Z");
    const sessions = [
      {
        id: "s1",
        category_id: "cat-1",
        location_label: "大学図書館",
        weather_code: null,
        temperature_c: null,
        pressure_hpa: null,
        pressure_diff_3h: null,
        pressure_diff_6h: null,
        day_type: "weekday" as const,
        univ_period: "period_1",
        started_at: "2026-11-25T00:00:00.000Z",
        ended_at: "2026-11-25T01:00:00.000Z",
        duration_sec: 3600,
      },
      {
        id: "s2",
        category_id: "cat-2",
        location_label: "Home",
        weather_code: null,
        temperature_c: null,
        pressure_hpa: null,
        pressure_diff_3h: null,
        pressure_diff_6h: null,
        day_type: "weekday" as const,
        univ_period: "period_2",
        started_at: "2026-11-24T02:00:00.000Z",
        ended_at: "2026-11-24T03:00:00.000Z",
        duration_sec: 3600,
      },
    ];

    const summary = buildDashboardSummary({
      sessions,
      activeRow: null,
      categories,
      settings: DEFAULT_APP_SETTINGS,
      now,
      filters: { category_id: "cat-1", location: "大学図書館", date: "2026-11-25" },
    });

    expect(summary.recent_sessions.map((s) => s.id)).toEqual(["s1"]);
  });

  it("extends streak past initial window even when today is not yet met", async () => {
    // Now: 2026-11-25 14:00 JST (today = 2026-11-25 has 0 min -> not met)
    // Initial 3-day window covers 2026-11-23..2026-11-25 (maxPossibleStreak = 2).
    // Yesterday (11-24) and 11-23 both meet 30m -> triggers older chunk fetch for 11-20..11-22.
    const now = new Date("2026-11-25T05:00:00.000Z");
    const allRows = [
      {
        id: "s-22",
        category_id: "cat-1",
        location_label: "Home",
        weather_code: null,
        temperature_c: null,
        pressure_hpa: null,
        pressure_diff_3h: null,
        pressure_diff_6h: null,
        day_type: "weekend" as const,
        univ_period: "period_1",
        started_at: "2026-11-22T01:00:00.000Z",
        ended_at: "2026-11-22T01:40:00.000Z",
        duration_sec: 2400,
      },
      {
        id: "s-23",
        category_id: "cat-1",
        location_label: "Home",
        weather_code: null,
        temperature_c: null,
        pressure_hpa: null,
        pressure_diff_3h: null,
        pressure_diff_6h: null,
        day_type: "holiday" as const,
        univ_period: "period_1",
        started_at: "2026-11-23T01:00:00.000Z",
        ended_at: "2026-11-23T01:40:00.000Z",
        duration_sec: 2400,
      },
      {
        id: "s-24",
        category_id: "cat-1",
        location_label: "Home",
        weather_code: null,
        temperature_c: null,
        pressure_hpa: null,
        pressure_diff_3h: null,
        pressure_diff_6h: null,
        day_type: "weekday" as const,
        univ_period: "period_1",
        started_at: "2026-11-24T01:00:00.000Z",
        ended_at: "2026-11-24T01:40:00.000Z",
        duration_sec: 2400,
      },
    ];

    let rangeFetchCalls = 0;
    const { id: _settingsId, ...settingsRow } = DEFAULT_APP_SETTINGS;
    void _settingsId;
    const { sql: fakeDb } = createFakeDb((q) => {
      if (q.text.includes("from study_settings")) return [settingsRow];
      if (q.text.includes("from study_categories")) return categories;
      if (q.text.includes("where ended_at is null")) return [];
      if (q.text.includes("where started_at >= $1")) {
        rangeFetchCalls += 1;
        const [startIso, maybeEnd] = q.values as string[];
        const endIso = q.text.includes("and started_at < $2") ? maybeEnd : undefined;
        return allRows.filter((r) => r.started_at >= startIso && (!endIso || r.started_at < endIso));
      }
      throw new Error(`Unexpected query: ${q.text}`);
    });

    const { getPublicDashboardData: realGetPublicDashboardData } =
      await vi.importActual<typeof import("@/lib/dashboard-service")>("@/lib/dashboard-service");
    const result = await realGetPublicDashboardData(fakeDb, undefined, now, 3);
    expect(rangeFetchCalls).toBe(2);
    expect(result.streak_days).toBe(3);

    // Querying an older date outside the 3-day window still returns that date's history
    const oldDateResult = await realGetPublicDashboardData(
      fakeDb,
      { date: "2026-11-22" },
      now,
      3
    );
    expect(oldDateResult.recent_sessions.map((s) => s.id)).toEqual(["s-22"]);
  });
});

describe("fetchSanitizedSessionsInRange", () => {
  it("pages by id until a short batch and never selects private columns", async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `id-${String(i).padStart(4, "0")}`);
    const { sql, queries } = createFakeDb((q) => {
      const after = q.text.includes("and id > ") ? (q.values[q.values.length - 2] as string) : null;
      const limit = q.values[q.values.length - 1] as number;
      return ids
        .filter((id) => after === null || id > after)
        .slice(0, limit)
        .map((id) => ({ id, started_at: "2026-11-25T00:00:00.000Z" }));
    });

    const rows = await fetchSanitizedSessionsInRange(sql, "2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z");
    expect(rows).toHaveLength(501);
    expect(queries).toHaveLength(2);
    expect(queries[1].values).toEqual(["2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z", "id-0499", 500]);
    for (const q of queries) {
      expect(q.text).toContain("from study_sessions");
      expect(q.text).not.toMatch(/memo|latitude|longitude|wifi_ssid|tag_id|user_id/);
    }
  });
});

const AUTH_HEADERS = { Authorization: "Bearer admin-secret" };

describe("GET /api/dashboard route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.API_SECRET = "admin-secret";
  });

  it("rejects requests without a valid session (401)", async () => {
    expect((await getDashboard(new Request("http://localhost/api/dashboard"))).status).toBe(401);
    expect(
      (
        await getDashboard(
          new Request("http://localhost/api/dashboard", { headers: { Authorization: "Bearer wrong" } })
        )
      ).status
    ).toBe(401);
  });

  it("validates query params for an authorized request", async () => {
    const badDate = await getDashboard(new Request("http://localhost/api/dashboard?date=2026/11/25", { headers: AUTH_HEADERS }));
    expect(badDate.status).toBe(400);

    const nonexistentDate = await getDashboard(
      new Request("http://localhost/api/dashboard?date=2026-02-31", { headers: AUTH_HEADERS })
    );
    expect(nonexistentDate.status).toBe(400);

    const badLimit = await getDashboard(new Request("http://localhost/api/dashboard?limit=999", { headers: AUTH_HEADERS }));
    expect(badLimit.status).toBe(400);

    mockGetPublicDashboardData.mockResolvedValueOnce({
      active_session: null,
      long_session_warning: false,
      today: { logical_date: "2026-11-25", day_type: "weekday", completed_sec: 0, goal_min: 180, categories: [] },
      week: { completed_sec: 0, categories: [] },
      streak_days: 0,
      settings_public: {
        day_boundary_hour: 4,
        streak_min_minutes: 30,
        daily_goal_weekday_min: 180,
        daily_goal_weekend_min: 360,
        long_session_warn_min: 360,
        univ_periods: [],
      },
      categories: [],
      locations: [],
      recent_sessions: [],
    });

    const ok = await getDashboard(new Request("http://localhost/api/dashboard?limit=20", { headers: AUTH_HEADERS }));
    expect(ok.status).toBe(200);
    expect(mockGetPublicDashboardData).toHaveBeenCalledTimes(1);
  });
});
