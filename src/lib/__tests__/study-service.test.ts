import { describe, expect, it } from "vitest";
import { createFakeDb, type FakeQuery } from "../db/fake-db";
import {
  DEFAULT_APP_SETTINGS,
  getAppSettings,
  getStudyStatus,
  resolveCategory,
  startStudySession,
  stopStudySession,
} from "../study-service";

const CAT_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const { id: _settingsId, ...SETTINGS_ROW } = DEFAULT_APP_SETTINGS;
void _settingsId;

const has = (q: FakeQuery, fragment: string) => q.text.includes(fragment);

class PgError extends Error {
  constructor(readonly code: string) {
    super(`pg error ${code}`);
  }
}

describe("getAppSettings", () => {
  it("returns the user's row with the legacy id", async () => {
    const { sql } = createFakeDb(() => [{ ...SETTINGS_ROW, day_boundary_hour: 5 }]);
    const settings = await getAppSettings(sql);
    expect(settings.day_boundary_hour).toBe(5);
    expect(settings.id).toBe(DEFAULT_APP_SETTINGS.id);
  });

  it("falls back to defaults when the user has no row", async () => {
    const { sql, queries } = createFakeDb(() => []);
    expect(await getAppSettings(sql)).toEqual(DEFAULT_APP_SETTINGS);
    expect(queries[0].text).toContain("from study_settings");
  });
});

describe("resolveCategory", () => {
  it("does not query by id when category_id is not a UUID", async () => {
    const { sql, queries } = createFakeDb((q) =>
      has(q, "where name = $1") ? [{ id: CAT_ID, name: "英語" }] : []
    );
    const category = await resolveCategory(sql, { category_id: "not-a-uuid", category_name: "英語" });
    expect(category).toMatchObject({ id: CAT_ID });
    expect(queries).toHaveLength(1);
    expect(queries[0].text).toContain("from study_categories where name = $1");
  });

  it("looks up by id first", async () => {
    const { sql, queries } = createFakeDb((q) => (has(q, "where id = $1") ? [{ id: CAT_ID }] : []));
    expect(await resolveCategory(sql, { category_id: CAT_ID })).toEqual({ id: CAT_ID });
    expect(queries[0].values).toEqual([CAT_ID]);
  });
});

describe("getStudyStatus", () => {
  it("returns the active session with its category name", async () => {
    const { sql } = createFakeDb((q) =>
      has(q, "where s.ended_at is null")
        ? [{ id: "sess-1", category_id: CAT_ID, started_at: "2026-12-11T03:00:00.000Z", category_name: "英語" }]
        : []
    );
    const result = await getStudyStatus(sql);
    expect(result).toEqual({
      ok: true,
      data: {
        is_active: true,
        active_session: {
          id: "sess-1",
          category_id: CAT_ID,
          category_name: "英語",
          started_at: "2026-12-11T03:00:00.000Z",
        },
      },
    });
  });

  it("returns the last used category when idle", async () => {
    const { sql } = createFakeDb((q) => {
      if (has(q, "from study_categories")) {
        return [
          { id: "c1", name: "数学", color: "#111111" },
          { id: "c2", name: "英語", color: "#222222" },
        ];
      }
      if (has(q, "order by started_at desc")) return [{ category_id: "c2" }];
      return [];
    });
    const result = await getStudyStatus(sql);
    expect(result.ok && !result.data.is_active && result.data.last_category).toEqual({
      id: "c2",
      name: "英語",
    });
  });
});

describe("startStudySession", () => {
  const baseHandler = (q: FakeQuery) => {
    if (has(q, "from study_categories where id = $1")) {
      return [{ id: CAT_ID, name: "英語", color: "#8B5CF6", sort_order: 0, is_archived: false }];
    }
    if (has(q, "from study_settings")) return [SETTINGS_ROW];
    if (has(q, "from study_spots")) return [];
    if (has(q, "insert into study_sessions")) {
      return [{ id: "new-sess", category_id: CAT_ID, location_label: "Other", started_at: "2026-12-11T03:00:00.000Z" }];
    }
    return [];
  };

  it("inserts for the LifeOS user without touching the plan links", async () => {
    const { sql, queries } = createFakeDb(baseHandler);
    const result = await startStudySession(sql, {
      category_id: CAT_ID,
      client_event_id: "evt-1",
      occurred_at: new Date("2026-12-11T03:00:00.000Z"),
      skip_weather: true,
    });

    expect(result).toMatchObject({
      ok: true,
      data: { already_exists: false, session_id: "new-sess", category_name: "英語" },
    });
    const insert = queries.find((q) => has(q, "insert into study_sessions"))!;
    expect(insert.text).toContain("current_setting('app.user_id', true)::uuid");
    expect(insert.text).not.toMatch(/goal_id|project_id|task_id/);
    expect(insert.values).toContain("evt-1");
    expect(insert.values).toContain("2026-12-11T03:00:00.000Z");
  });

  it("returns 409 when another session is active", async () => {
    const { sql, queries } = createFakeDb((q) =>
      has(q, "where ended_at is null") ? [{ id: "active" }] : baseHandler(q)
    );
    const result = await startStudySession(sql, { category_id: CAT_ID, skip_weather: true });
    expect(result).toEqual({ ok: false, status: 409, error: "A study session is already active." });
    expect(queries.some((q) => has(q, "insert into"))).toBe(false);
  });

  it("treats a unique violation on the idempotency key as already_exists", async () => {
    let startLookups = 0;
    const { sql } = createFakeDb((q) => {
      if (has(q, "where s.start_event_id = $1")) {
        startLookups += 1;
        return startLookups === 1
          ? []
          : [{ id: "peer-sess", category_id: CAT_ID, location_label: "Home", started_at: "2026-12-11T03:00:00.000Z", category_name: "英語" }];
      }
      if (has(q, "insert into study_sessions")) throw new PgError("23505");
      return baseHandler(q);
    });

    const result = await startStudySession(sql, {
      category_id: CAT_ID,
      client_event_id: "evt-race",
      skip_weather: true,
    });
    expect(result).toMatchObject({ ok: true, data: { already_exists: true, session_id: "peer-sess" } });
  });

  it("rethrows unexpected database errors", async () => {
    const { sql } = createFakeDb((q) => {
      if (has(q, "insert into study_sessions")) throw new PgError("57014");
      return baseHandler(q);
    });
    await expect(startStudySession(sql, { category_id: CAT_ID, skip_weather: true })).rejects.toThrow(
      "pg error 57014"
    );
  });
});

describe("stopStudySession concurrent idempotency", () => {
  it("returns 200 already_exists when concurrent duplicate stop updates 0 rows", async () => {
    let stopEventLookupCount = 0;

    const { sql, queries } = createFakeDb((q) => {
      if (has(q, "from study_settings")) return [SETTINGS_ROW];
      if (has(q, "where s.stop_event_id = $1")) {
        stopEventLookupCount += 1;
        // 1st lookup (pre-check): not yet updated by racing peer
        if (stopEventLookupCount === 1) return [];
        // 2nd lookup (post-0-row-update re-check): peer committed the stop
        return [
          { id: "sess-1", duration_sec: 1800, ended_at: "2026-11-25T10:30:00.000Z", category_name: "英語" },
        ];
      }
      if (has(q, "where s.ended_at is null")) {
        return [{ id: "sess-1", started_at: "2026-11-25T10:00:00.000Z", category_name: "英語" }];
      }
      // Simulates 0 rows updated because racing peer already set ended_at
      if (has(q, "update study_sessions")) return [];
      if (has(q, "sum(duration_sec)")) return [{ total_sec: 1800 }];
      throw new Error(`Unexpected query: ${q.text}`);
    });

    const result = await stopStudySession(sql, {
      client_event_id: "evt-stop-race",
      occurred_at: new Date("2026-11-25T10:30:00.000Z"),
    });

    expect(result).toEqual({
      ok: true,
      data: {
        status: "stopped",
        already_exists: true,
        session_id: "sess-1",
        category_name: "英語",
        duration_sec: 1800,
        duration_min: 30,
        today_total_min: 30,
      },
    });
    expect(stopEventLookupCount).toBe(2);
    const update = queries.find((q) => has(q, "update study_sessions"))!;
    expect(update.text).toContain("and ended_at is null");
  });

  it("stops the active session and reports today's total", async () => {
    const { sql } = createFakeDb((q) => {
      if (has(q, "from study_settings")) return [SETTINGS_ROW];
      if (has(q, "where s.ended_at is null")) {
        return [{ id: "sess-1", started_at: "2026-11-25T10:00:00.000Z", category_name: "英語" }];
      }
      if (has(q, "update study_sessions")) return [{ id: "sess-1" }];
      if (has(q, "sum(duration_sec)")) return [{ total_sec: 5400 }];
      return [];
    });

    const result = await stopStudySession(sql, { occurred_at: new Date("2026-11-25T10:45:00.000Z") });
    expect(result).toEqual({
      ok: true,
      data: {
        status: "stopped",
        already_exists: false,
        session_id: "sess-1",
        category_name: "英語",
        duration_sec: 2700,
        duration_min: 45,
        today_total_min: 90,
      },
    });
  });

  it("returns 404 when nothing is active", async () => {
    const { sql } = createFakeDb((q) => (has(q, "from study_settings") ? [SETTINGS_ROW] : []));
    expect(await stopStudySession(sql, {})).toEqual({
      ok: false,
      status: 404,
      error: "No active study session found.",
    });
  });
});
