import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidHexColor, isValidSpotGroup, validateUnivPeriods } from "@/lib/admin-validation";

const mockGetSupabaseAdmin = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdmin: () => mockGetSupabaseAdmin(),
}));

import { POST as postVerify } from "../verify/route";
import { GET as getSessions, POST as postSession } from "../sessions/route";
import { DELETE as deleteSession, PATCH as patchSession } from "../sessions/[id]/route";
import { GET as getCategories, POST as postCategory } from "../categories/route";
import { DELETE as deleteSpot, GET as getSpots, POST as postSpot } from "../spots/route";
import { POST as postReapplySpot } from "../spots/[id]/reapply/route";
import { GET as getSettings, PATCH as patchSettings } from "../settings/route";
import { POST as postReapplyPeriods } from "../settings/reapply-periods/route";

const AUTH_HEADERS = { Authorization: "Bearer admin-secret" };

describe("admin validation helpers", () => {
  it("validates hex colors and spot groups", () => {
    expect(isValidHexColor("#3B82F6")).toBe(true);
    expect(isValidHexColor("3B82F6")).toBe(false);
    expect(isValidHexColor("#FFF")).toBe(false);
    expect(isValidSpotGroup("Univ")).toBe(true);
    expect(isValidSpotGroup("Library")).toBe(false);
  });

  it("validates univ_periods array strictly", () => {
    expect(
      validateUnivPeriods([{ key: "p1", label: "1限", start: "08:50", end: "10:20" }]).ok
    ).toBe(true);
    // Overnight wrap-around is allowed
    expect(
      validateUnivPeriods([{ key: "late", label: "深夜", start: "23:00", end: "04:00" }]).ok
    ).toBe(true);
    // Identical start and end is rejected
    expect(
      validateUnivPeriods([{ key: "p1", label: "1限", start: "09:00", end: "09:00" }]).ok
    ).toBe(false);
    expect(validateUnivPeriods([]).ok).toBe(false);
    expect(
      validateUnivPeriods([{ key: "p1", label: "1限", start: "25:00", end: "10:20" }]).ok
    ).toBe(false);
    expect(
      validateUnivPeriods([
        { key: "dup", label: "A", start: "08:00", end: "09:00" },
        { key: "dup", label: "B", start: "09:00", end: "10:00" },
      ]).ok
    ).toBe(false);
  });
});

describe("/api/admin/* routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.API_SECRET = "admin-secret";
  });

  it("enforces Bearer auth (401) across all admin endpoints", async () => {
    const ctx = { params: Promise.resolve({ id: "id-1" }) };
    expect((await postVerify(new Request("http://localhost/api/admin/verify", { method: "POST" }))).status).toBe(401);
    expect((await getSessions(new Request("http://localhost/api/admin/sessions"))).status).toBe(401);
    expect((await postSession(new Request("http://localhost/api/admin/sessions", { method: "POST" }))).status).toBe(401);
    expect((await patchSession(new Request("http://localhost/api/admin/sessions/1", { method: "PATCH" }), ctx)).status).toBe(401);
    expect((await deleteSession(new Request("http://localhost/api/admin/sessions/1", { method: "DELETE" }), ctx)).status).toBe(401);
    expect((await getCategories(new Request("http://localhost/api/admin/categories"))).status).toBe(401);
    expect((await getSpots(new Request("http://localhost/api/admin/spots"))).status).toBe(401);
    expect((await deleteSpot(new Request("http://localhost/api/admin/spots?id=1", { method: "DELETE" }))).status).toBe(401);
    expect((await postReapplySpot(new Request("http://localhost/api/admin/spots/1/reapply", { method: "POST" }), ctx)).status).toBe(401);
    expect((await getSettings(new Request("http://localhost/api/admin/settings"))).status).toBe(401);
    expect((await postReapplyPeriods(new Request("http://localhost/api/admin/settings/reapply-periods", { method: "POST" }))).status).toBe(401);
  });

  it("POST /api/admin/verify succeeds with valid Bearer token", async () => {
    const res = await postVerify(
      new Request("http://localhost/api/admin/verify", { method: "POST", headers: AUTH_HEADERS })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("validates payloads on categories, spots, and settings", async () => {
    const badColor = await postCategory(
      new Request("http://localhost/api/admin/categories", {
        method: "POST",
        headers: AUTH_HEADERS,
        body: JSON.stringify({ name: "Test", color: "blue" }),
      })
    );
    expect(badColor.status).toBe(400);

    const badSpot = await postSpot(
      new Request("http://localhost/api/admin/spots", {
        method: "POST",
        headers: AUTH_HEADERS,
        body: JSON.stringify({ name: "Home", latitude: 35.0, longitude: 135.7, radius_m: -10 }),
      })
    );
    expect(badSpot.status).toBe(400);

    const badSetting = await patchSettings(
      new Request("http://localhost/api/admin/settings", {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({ day_boundary_hour: "" }),
      })
    );
    expect(badSetting.status).toBe(400);

    const badReapply = await postReapplySpot(
      new Request("http://localhost/api/admin/spots/library/reapply", {
        method: "POST",
        headers: AUTH_HEADERS,
        body: JSON.stringify({ include_all: "false" }),
      }),
      { params: Promise.resolve({ id: "library" }) }
    );
    expect(badReapply.status).toBe(400);

    const badOrder = await postSession(
      new Request("http://localhost/api/admin/sessions", {
        method: "POST",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          category_id: "cat-1",
          started_at: "2026-11-25T10:00:00Z",
          ended_at: "2026-11-25T09:00:00Z",
        }),
      })
    );
    expect(badOrder.status).toBe(400);
  });

  it("POST /api/admin/spots/[id]/reapply re-evaluates nested spots and updates matched sessions", async () => {
    const updatedSessions: Array<{ id: string; spot_id: string | null; location_label: string }> = [];

    mockGetSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "spots") {
          return {
            select: async () => ({
              data: [
                {
                  id: "campus",
                  name: "大学キャンパス",
                  spot_group: "Univ",
                  latitude: 35.0262,
                  longitude: 135.7808,
                  radius_m: 300,
                  wifi_ssid: null,
                  created_at: "2026-11-25T00:00:00Z",
                },
                {
                  id: "library",
                  name: "大学図書館",
                  spot_group: "Univ",
                  latitude: 35.0264,
                  longitude: 135.781,
                  radius_m: 40,
                  wifi_ssid: null,
                  created_at: "2026-11-25T00:00:00Z",
                },
              ],
              error: null,
            }),
          };
        }
        if (table === "study_sessions") {
          return {
            select: () => ({
              or: () => ({
                order: () => ({
                  limit: () => ({
                    is: async () => ({
                      data: [
                        {
                          id: "s1",
                          spot_id: null,
                          location_label: "Other",
                          latitude: 35.02635,
                          longitude: 135.78095,
                          wifi_ssid: null,
                        },
                        {
                          id: "s2",
                          spot_id: null,
                          location_label: "Other",
                          latitude: 35.02635,
                          longitude: 135.78095,
                          wifi_ssid: null,
                        },
                      ],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
            update: (payload: { spot_id: string | null; location_label: string }) => ({
              eq: async (_col: string, id: string) => {
                if (id === "s2") {
                  return { error: { message: "db error" } };
                }
                updatedSessions.push({ id, ...payload });
                return { error: null };
              },
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await postReapplySpot(
      new Request("http://localhost/api/admin/spots/library/reapply", {
        method: "POST",
        headers: AUTH_HEADERS,
      }),
      { params: Promise.resolve({ id: "library" }) }
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      evaluated_count: 2,
      updated_count: 1,
      failed_count: 1,
      failed_session_ids: ["s2"],
    });
    expect(updatedSessions).toEqual([
      { id: "s1", spot_id: "library", location_label: "大学図書館" },
    ]);
  });

  it("POST /api/admin/settings/reapply-periods re-classifies sessions with the saved timetable", async () => {
    const updated: Array<{ id: string; univ_period: string | null }> = [];
    const sessions = [
      // 10:00 JST -> p2 (was unclassified)
      { id: "s1", started_at: "2026-11-25T01:00:00Z", univ_period: null },
      // 09:00 JST -> p1 (already correct, no update)
      { id: "s2", started_at: "2026-11-25T00:00:00Z", univ_period: "p1" },
      // 22:00 JST -> outside all periods (stale key cleared)
      { id: "s3", started_at: "2026-11-25T13:00:00Z", univ_period: "old_key" },
      // 10:30 JST -> p2, but the update fails
      { id: "s4", started_at: "2026-11-25T01:30:00Z", univ_period: null },
    ];

    mockGetSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "app_settings") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    univ_periods: [
                      { key: "p1", label: "1限", start: "08:50", end: "09:50" },
                      { key: "p2", label: "2限", start: "09:50", end: "12:00" },
                    ],
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "study_sessions") {
          return {
            select: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: sessions, error: null }),
              }),
            }),
            update: (payload: { univ_period: string | null }) => ({
              eq: async (_col: string, id: string) => {
                if (id === "s4") return { error: { message: "db error" } };
                updated.push({ id, ...payload });
                return { error: null };
              },
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await postReapplyPeriods(
      new Request("http://localhost/api/admin/settings/reapply-periods", {
        method: "POST",
        headers: AUTH_HEADERS,
      })
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      evaluated_count: 4,
      updated_count: 2,
      failed_count: 1,
      failed_session_ids: ["s4"],
    });
    expect(updated).toEqual([
      { id: "s1", univ_period: "p2" },
      { id: "s3", univ_period: null },
    ]);
  });

  it("POST /api/admin/settings/reapply-periods aborts when settings cannot be loaded", async () => {
    const update = vi.fn();
    mockGetSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "app_settings") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: { message: "down" } }),
              }),
            }),
          };
        }
        return { update };
      },
    });

    const res = await postReapplyPeriods(
      new Request("http://localhost/api/admin/settings/reapply-periods", {
        method: "POST",
        headers: AUTH_HEADERS,
      })
    );
    expect(res.status).toBe(500);
    expect(update).not.toHaveBeenCalled();
  });

  it("GET /api/admin/sessions applies category, location and logical-date filters", async () => {
    const calls: Array<[string, ...unknown[]]> = [];
    const query: Record<string, unknown> = {};
    for (const method of ["select", "order", "range", "eq", "gte", "lt", "is", "or"]) {
      query[method] = (...args: unknown[]) => {
        calls.push([method, ...args]);
        return query;
      };
    }
    query.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });

    mockGetSupabaseAdmin.mockReturnValue({
      from: (table: string) => {
        if (table === "app_settings") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { day_boundary_hour: 4 }, error: null }),
              }),
            }),
          };
        }
        if (table === "categories") {
          return { select: async () => ({ data: [], error: null }) };
        }
        return query;
      },
    });

    const res = await getSessions(
      new Request(
        "http://localhost/api/admin/sessions?category_id=cat-1&location=%E5%9B%B3%E6%9B%B8%E9%A4%A8&date=2026-11-25",
        { headers: AUTH_HEADERS }
      )
    );
    expect(res.status).toBe(200);
    expect(calls).toContainEqual(["eq", "category_id", "cat-1"]);
    expect(calls).toContainEqual(["eq", "location_label", "図書館"]);
    // Logical day 2026-11-25 starts at 04:00 JST (= 19:00 UTC the day before)
    expect(calls).toContainEqual(["gte", "started_at", "2026-11-24T19:00:00.000Z"]);
    expect(calls).toContainEqual(["lt", "started_at", "2026-11-25T19:00:00.000Z"]);
  });

  it("GET /api/admin/sessions rejects an invalid date filter", async () => {
    for (const bad of ["2026/11/25", "2026-02-31", "2026-13-45"]) {
      const res = await getSessions(
        new Request(`http://localhost/api/admin/sessions?date=${encodeURIComponent(bad)}`, {
          headers: AUTH_HEADERS,
        })
      );
      expect(res.status).toBe(400);
    }
  });
});
