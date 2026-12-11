import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidHexColor, isValidSpotGroup, validateUnivPeriods } from "@/lib/admin-validation";

import { createFakeDb, type FakeDb, type FakeQuery } from "@/lib/db/fake-db";

let db: FakeDb = createFakeDb();

vi.mock("@/lib/db/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/db/client")>("@/lib/db/client");
  return {
    ...actual,
    withUserTransaction: (fn: (tx: unknown, userId: string) => unknown) => fn(db.sql, "user-1"),
  };
});

const has = (q: FakeQuery, fragment: string) => q.text.includes(fragment);
const CAMPUS_ID = "aaaaaaaa-0000-4000-8000-0000000000c1";
const LIBRARY_ID = "aaaaaaaa-0000-4000-8000-0000000000c2";
const SESSION_ID = "bbbbbbbb-0000-4000-8000-000000000001";

class PgError extends Error {
  constructor(readonly code: string) {
    super(`pg error ${code}`);
  }
}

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
    db = createFakeDb();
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
    const spots = [
      { id: CAMPUS_ID, name: "大学キャンパス", spot_group: "Univ", latitude: 35.0262, longitude: 135.7808, radius_m: 300, wifi_ssid: null, created_at: "2026-11-25T00:00:00Z" },
      { id: LIBRARY_ID, name: "大学図書館", spot_group: "Univ", latitude: 35.0264, longitude: 135.781, radius_m: 40, wifi_ssid: null, created_at: "2026-11-25T00:00:00Z" },
    ];
    const near = { spot_id: null, location_label: "Other", latitude: 35.02635, longitude: 135.78095, wifi_ssid: null };
    db = createFakeDb((q) => {
      if (has(q, "from study_spots")) return spots;
      if (has(q, "from study_sessions")) return [{ id: "s1", ...near }, { id: "s2", ...near }];
      if (has(q, "update study_sessions")) return [{}, {}];
      throw new Error(`Unexpected query: ${q.text}`);
    });

    const res = await postReapplySpot(
      new Request(`http://localhost/api/admin/spots/${LIBRARY_ID}/reapply`, {
        method: "POST",
        headers: AUTH_HEADERS,
      }),
      { params: Promise.resolve({ id: LIBRARY_ID }) }
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      evaluated_count: 2,
      updated_count: 2,
      failed_count: 0,
      failed_session_ids: [],
    });
    const select = db.queries.find((q) => has(q, "from study_sessions"))!;
    expect(select.text).toContain("and spot_id is null");
    // Same target spot -> one grouped UPDATE for both sessions
    const updates = db.queries.filter((q) => has(q, "update study_sessions"));
    expect(updates).toHaveLength(1);
    expect(updates[0].values).toEqual([LIBRARY_ID, "大学図書館", { helper: [["s1", "s2"]] }]);
  });

  it("POST /api/admin/spots/[id]/reapply returns 404 for an unknown or malformed spot id", async () => {
    db = createFakeDb((q) => (has(q, "from study_spots") ? [] : []));
    const unknown = await postReapplySpot(
      new Request(`http://localhost/api/admin/spots/${CAMPUS_ID}/reapply`, { method: "POST", headers: AUTH_HEADERS }),
      { params: Promise.resolve({ id: CAMPUS_ID }) }
    );
    expect(unknown.status).toBe(404);

    const malformed = await postReapplySpot(
      new Request("http://localhost/api/admin/spots/library/reapply", { method: "POST", headers: AUTH_HEADERS }),
      { params: Promise.resolve({ id: "library" }) }
    );
    expect(malformed.status).toBe(404);
  });

  it("POST /api/admin/settings/reapply-periods re-classifies sessions with the saved timetable", async () => {
    const sessions = [
      // 10:00 JST -> p2 (was unclassified)
      { id: "s1", started_at: "2026-11-25T01:00:00Z", univ_period: null },
      // 09:00 JST -> p1 (already correct, no update)
      { id: "s2", started_at: "2026-11-25T00:00:00Z", univ_period: "p1" },
      // 22:00 JST -> outside all periods (stale key cleared)
      { id: "s3", started_at: "2026-11-25T13:00:00Z", univ_period: "old_key" },
      // 10:30 JST -> p2 (was unclassified)
      { id: "s4", started_at: "2026-11-25T01:30:00Z", univ_period: null },
    ];
    db = createFakeDb((q) => {
      if (has(q, "from study_settings")) {
        return [
          {
            day_boundary_hour: 4,
            univ_periods: [
              { key: "p1", label: "1限", start: "08:50", end: "09:50" },
              { key: "p2", label: "2限", start: "09:50", end: "12:00" },
            ],
          },
        ];
      }
      if (has(q, "select id, started_at, univ_period")) return sessions;
      if (has(q, "update study_sessions")) {
        const ids = (q.values[1] as { helper: [string[]] }).helper[0];
        return ids.map(() => ({}));
      }
      throw new Error(`Unexpected query: ${q.text}`);
    });

    const res = await postReapplyPeriods(
      new Request("http://localhost/api/admin/settings/reapply-periods", {
        method: "POST",
        headers: AUTH_HEADERS,
      })
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      evaluated_count: 4,
      updated_count: 3,
      failed_count: 0,
      failed_session_ids: [],
    });
    const updates = db.queries.filter((q) => has(q, "update study_sessions"));
    expect(updates.map((q) => q.values)).toEqual([
      ["p2", { helper: [["s1", "s4"]] }],
      [null, { helper: [["s3"]] }],
    ]);
  });

  it("POST /api/admin/settings/reapply-periods returns 500 and updates nothing on a database error", async () => {
    db = createFakeDb((q) => {
      if (has(q, "from study_settings")) throw new Error("connection lost");
      return [];
    });

    const res = await postReapplyPeriods(
      new Request("http://localhost/api/admin/settings/reapply-periods", {
        method: "POST",
        headers: AUTH_HEADERS,
      })
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Database error." });
    expect(db.queries.some((q) => has(q, "update study_sessions"))).toBe(false);
  });

  it("GET /api/admin/sessions applies category, location and logical-date filters", async () => {
    db = createFakeDb((q) => (has(q, "from study_settings") ? [{ day_boundary_hour: 4 }] : []));

    const res = await getSessions(
      new Request(
        `http://localhost/api/admin/sessions?category_id=${CAMPUS_ID}&location=%E5%9B%B3%E6%9B%B8%E9%A4%A8&date=2026-11-25&limit=20&offset=40`,
        { headers: AUTH_HEADERS }
      )
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessions: [], has_more: false });

    const select = db.queries.find((q) => has(q, "from study_sessions"))!;
    expect(select.text).toContain("and category_id = $1");
    expect(select.text).toContain("and location_label = $2");
    expect(select.text).toContain("and started_at >= $3 and started_at < $4");
    expect(select.text).not.toMatch(/user_id|goal_id|project_id|task_id/);
    // Logical day 2026-11-25 starts at 04:00 JST (= 19:00 UTC the day before); one extra row for has_more
    expect(select.values).toEqual([
      CAMPUS_ID,
      "図書館",
      "2026-11-24T19:00:00.000Z",
      "2026-11-25T19:00:00.000Z",
      21,
      40,
    ]);
  });

  it("PATCH /api/admin/sessions/[id] returns 409 when reopening while another session is active", async () => {
    db = createFakeDb((q) => {
      if (has(q, "from study_sessions where id = $1")) {
        return [{ id: SESSION_ID, category_id: CAMPUS_ID, started_at: "2026-11-25T01:00:00Z", ended_at: "2026-11-25T02:00:00Z" }];
      }
      if (has(q, "update study_sessions")) throw new PgError("23505");
      return [];
    });

    const res = await patchSession(
      new Request(`http://localhost/api/admin/sessions/${SESSION_ID}`, {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({ ended_at: null }),
      }),
      { params: Promise.resolve({ id: SESSION_ID }) }
    );
    expect(res.status).toBe(409);
    const update = db.queries.find((q) => has(q, "update study_sessions"))!;
    expect(update.values[0]).toEqual({ helper: [{ ended_at: null, duration_sec: null }] });
  });

  it("returns 404 for malformed ids instead of querying", async () => {
    const res = await deleteSession(
      new Request("http://localhost/api/admin/sessions/not-a-uuid", { method: "DELETE", headers: AUTH_HEADERS }),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    );
    expect(res.status).toBe(404);
    expect(db.queries).toHaveLength(0);
  });

  it("POST /api/admin/categories maps a duplicate name to 409 and writes for the LifeOS user", async () => {
    db = createFakeDb((q) => {
      if (has(q, "insert into study_categories")) throw new PgError("23505");
      return [];
    });
    const res = await postCategory(
      new Request("http://localhost/api/admin/categories", {
        method: "POST",
        headers: AUTH_HEADERS,
        body: JSON.stringify({ name: "英語", color: "#8B5CF6" }),
      })
    );
    expect(res.status).toBe(409);
    expect(db.queries[0].text).toContain("current_setting('app.user_id', true)::uuid");
  });

  it("PATCH /api/admin/settings upserts the whole row with univ_periods as jsonb", async () => {
    db = createFakeDb((q) => {
      if (has(q, "select day_boundary_hour")) return [];
      if (has(q, "insert into study_settings")) return [{ day_boundary_hour: 5 }];
      return [];
    });
    const res = await patchSettings(
      new Request("http://localhost/api/admin/settings", {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({ day_boundary_hour: 5 }),
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ settings: { id: 1, day_boundary_hour: 5 } });
    const upsert = db.queries.find((q) => has(q, "insert into study_settings"))!;
    expect(upsert.text).toContain("on conflict (user_id) do update set");
    expect(upsert.values[0]).toBe(5);
    expect(upsert.values[5]).toMatchObject({ json: expect.any(Array) });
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
