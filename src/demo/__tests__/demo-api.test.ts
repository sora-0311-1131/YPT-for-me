import { beforeEach, describe, expect, it } from "vitest";
import type { PublicAnalyticsResponse } from "@/lib/analytics-service";
import type { PublicDashboardResponse } from "@/lib/dashboard-service";
import { findMatchingSpot, parseSpotWifiSsids } from "@/lib/geo";
import { getLogicalDateJst } from "@/lib/time";
import type { AdminSessionDto, AppSettingsRow, CategoryRow, SpotRow } from "@/lib/types";
import { handleDemoRequest } from "../router";
import { createSeed, SEED_DAYS, UNREGISTERED_SSID } from "../seed";
import { getDemoState, resetDemoState } from "../store";

const ORIGIN = "https://demo.example";

async function call<T = Record<string, unknown>>(
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; json: T }> {
  const res = await handleDemoRequest(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
  return { status: res.status, json: (await res.json()) as T };
}

describe("demo seed", () => {
  const now = new Date("2026-12-05T12:00:00.000Z"); // 21:00 JST, Saturday
  const seed = createSeed(now);

  it("covers the configured history with finished sessions only", () => {
    expect(seed.sessions.length).toBeGreaterThan(SEED_DAYS);
    expect(seed.sessions.every((s) => s.ended_at !== null && s.duration_sec !== null)).toBe(true);
    expect(seed.sessions.every((s) => new Date(s.ended_at!).getTime() <= now.getTime())).toBe(true);
  });

  it("starts with nothing to review and two sessions at an unregistered Wi-Fi spot", () => {
    expect(seed.sessions.filter((s) => s.needs_review)).toHaveLength(0);
    const unregistered = seed.sessions.filter(
      (s) => s.spot_id === null && s.wifi_ssid === UNREGISTERED_SSID
    );
    expect(unregistered).toHaveLength(2);
  });

  it("is deterministic for the same day", () => {
    expect(createSeed(now).sessions).toEqual(seed.sessions);
  });

  it("keeps sessions from overlapping", () => {
    const sorted = [...seed.sessions].sort((a, b) => a.started_at.localeCompare(b.started_at));
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i].started_at >= sorted[i - 1].ended_at!).toBe(true);
    }
  });

  it("spreads sessions across every pressure band", () => {
    const pressures = seed.sessions.map((s) => s.pressure_hpa ?? 0);
    expect(pressures.some((p) => p < 1005)).toBe(true);
    expect(pressures.some((p) => p >= 1005 && p <= 1015)).toBe(true);
    expect(pressures.some((p) => p > 1015)).toBe(true);
  });
});

describe("demo API", () => {
  beforeEach(() => {
    resetDemoState();
  });

  it("answers the dashboard and analytics with the production shapes", async () => {
    const dashboard = await call<PublicDashboardResponse>("GET", "/api/dashboard");
    expect(dashboard.status).toBe(200);
    expect(dashboard.json.active_session).toBeNull();
    expect(dashboard.json.streak_days).toBeGreaterThan(0);
    expect(dashboard.json.categories).toHaveLength(5);

    const analytics = await call<PublicAnalyticsResponse>("GET", "/api/analytics?days=90");
    expect(analytics.status).toBe(200);
    expect(analytics.json).toHaveProperty("pressure_trend");

    const badDays = await call("GET", "/api/analytics?days=3");
    expect(badDays.status).toBe(400);
  });

  it("starts and stops a session from the pretend shortcut button", async () => {
    const started = await call<{ action: string }>("POST", "/api/study/toggle");
    expect(started.status).toBe(201);
    expect(started.json.action).toBe("started");

    const dashboard = await call<PublicDashboardResponse>("GET", "/api/dashboard");
    expect(dashboard.json.active_session).not.toBeNull();

    const stopped = await call<{ status: string }>("POST", "/api/study/stop", {});
    expect(stopped.status).toBe(200);
    expect(stopped.json.status).toBe("stopped");

    const again = await call("POST", "/api/study/stop", {});
    expect(again.status).toBe(404);
  });

  it("starts with the picked subject and stops with a second press, like the shortcut", async () => {
    const started = await call<{ action: string; category_name: string }>(
      "POST",
      "/api/study/toggle?category_id=cat-cert"
    );
    expect(started.status).toBe(201);
    expect(started.json.category_name).toBe("資格");

    const stopped = await call<{ action: string; category_name: string }>(
      "POST",
      "/api/study/toggle"
    );
    expect(stopped.status).toBe(200);
    expect(stopped.json.action).toBe("stopped");
    expect(stopped.json.category_name).toBe("資格");

    const unknown = await call("POST", "/api/study/toggle?category_id=cat-missing");
    expect(unknown.status).toBe(404);
  });

  it("fills a random spot, its Wi-Fi, a point inside it and weather on every start", async () => {
    for (let i = 0; i < 20; i += 1) {
      await call("POST", "/api/study/toggle");
      const state = getDemoState();
      const active = state.sessions.find((s) => s.ended_at === null)!;
      const spot = state.spots.find((s) => s.id === active.spot_id)!;
      expect(spot).toBeDefined();
      expect(active.location_label).toBe(spot.name);
      expect(parseSpotWifiSsids(spot.wifi_ssid)).toContain(active.wifi_ssid);
      expect(findMatchingSpot(active.latitude, active.longitude, state.spots)?.spot.id).toBe(spot.id);
      expect(active.weather_code).not.toBeNull();
      expect(active.pressure_hpa).toBeGreaterThan(990);
      expect(active.pressure_hpa).toBeLessThan(1035);
      await call("POST", "/api/study/toggle");
    }
  });

  it("lists, filters and pages sessions", async () => {
    const noReview = await call<{ sessions: AdminSessionDto[] }>(
      "GET",
      "/api/admin/sessions?needs_review=true&limit=200"
    );
    expect(noReview.json.sessions).toHaveLength(0);

    const flagged = getDemoState().sessions[0];
    await call("PATCH", `/api/admin/sessions/${flagged.id}`, { needs_review: true });
    const review = await call<{ sessions: AdminSessionDto[] }>(
      "GET",
      "/api/admin/sessions?needs_review=true&limit=200"
    );
    expect(review.json.sessions.map((s) => s.id)).toEqual([flagged.id]);

    const unregistered = await call<{ sessions: AdminSessionDto[] }>(
      "GET",
      "/api/admin/sessions?unregistered_spot=true&limit=200"
    );
    expect(unregistered.json.sessions).toHaveLength(2);

    const page = await call<{ sessions: AdminSessionDto[]; has_more: boolean }>(
      "GET",
      "/api/admin/sessions?limit=10&offset=0"
    );
    expect(page.json.sessions).toHaveLength(10);
    expect(page.json.has_more).toBe(true);

    const bad = await call("GET", "/api/admin/sessions?date=2026-02-31");
    expect(bad.status).toBe(400);
  });

  it("creates, edits and deletes a session, and the dashboard follows", async () => {
    const before = await call<PublicDashboardResponse>("GET", "/api/dashboard");
    const now = Date.now();
    const created = await call<{ session: AdminSessionDto }>("POST", "/api/admin/sessions", {
      category_id: "cat-assignment",
      spot_id: "spot-home",
      started_at: new Date(now - 40 * 60_000).toISOString(),
      ended_at: new Date(now - 10 * 60_000).toISOString(),
    });
    expect(created.status).toBe(201);
    expect(created.json.session.location_label).toBe("自宅");

    const settings = getDemoState().settings;
    const sameLogicalDay =
      getLogicalDateJst(new Date(now - 40 * 60_000), settings.day_boundary_hour) ===
      before.json.today.logical_date;
    const after = await call<PublicDashboardResponse>("GET", "/api/dashboard");
    if (sameLogicalDay) {
      expect(after.json.today.completed_sec).toBe(before.json.today.completed_sec + 30 * 60);
    }

    const id = created.json.session.id;
    const patched = await call<{ session: AdminSessionDto }>("PATCH", `/api/admin/sessions/${id}`, {
      memo: "デモで追加",
      category_id: "cat-english",
    });
    expect(patched.status).toBe(200);
    expect(patched.json.session.category_name).toBe("英語");

    const invalid = await call("PATCH", `/api/admin/sessions/${id}`, {
      ended_at: new Date(now - 60 * 60_000).toISOString(),
    });
    expect(invalid.status).toBe(400);

    const deleted = await call("DELETE", `/api/admin/sessions/${id}`);
    expect(deleted.status).toBe(200);
    const missing = await call("DELETE", `/api/admin/sessions/${id}`);
    expect(missing.status).toBe(404);
  });

  it("refuses to reopen a session while another one is running", async () => {
    await call("POST", "/api/study/toggle");
    const finished = getDemoState().sessions.find((s) => s.ended_at !== null)!;
    const res = await call("PATCH", `/api/admin/sessions/${finished.id}`, { ended_at: null });
    expect(res.status).toBe(409);
  });

  it("manages categories with name uniqueness", async () => {
    const created = await call<{ category: CategoryRow }>("POST", "/api/admin/categories", {
      name: "化学",
      color: "#14B8A6",
    });
    expect(created.status).toBe(201);
    const dup = await call("POST", "/api/admin/categories", { name: "化学" });
    expect(dup.status).toBe(409);
    const badColor = await call("POST", "/api/admin/categories", { name: "物理", color: "red" });
    expect(badColor.status).toBe(400);

    const archived = await call<{ category: CategoryRow }>("PATCH", "/api/admin/categories", {
      id: created.json.category.id,
      is_archived: true,
    });
    expect(archived.json.category.is_archived).toBe(true);
  });

  it("registers a spot from an unregistered Wi-Fi and reapplies it to past sessions", async () => {
    const before = await call<{ unregistered_wifi_ssids: Array<{ ssid: string }> }>(
      "GET",
      "/api/admin/spots"
    );
    expect(before.json.unregistered_wifi_ssids.map((w) => w.ssid)).toContain(UNREGISTERED_SSID);

    const created = await call<{ spot: SpotRow }>("POST", "/api/admin/spots", {
      name: "友達の家",
      spot_group: "Other",
      latitude: 35.6702,
      longitude: 139.7745,
      radius_m: 50,
      wifi_ssid: UNREGISTERED_SSID,
    });
    expect(created.status).toBe(201);

    const reapplied = await call<{ updated_count: number }>(
      "POST",
      `/api/admin/spots/${created.json.spot.id}/reapply`
    );
    expect(reapplied.json.updated_count).toBe(2);

    const unregistered = await call<{ sessions: AdminSessionDto[] }>(
      "GET",
      "/api/admin/sessions?unregistered_spot=true&limit=200"
    );
    expect(unregistered.json.sessions).toHaveLength(0);

    const removed = await call("DELETE", `/api/admin/spots?id=${created.json.spot.id}`);
    expect(removed.status).toBe(200);
    expect(getDemoState().sessions.some((s) => s.spot_id === created.json.spot.id)).toBe(false);
  });

  it("updates settings with validation and reapplies the timetable", async () => {
    const updated = await call<{ settings: AppSettingsRow }>("PATCH", "/api/admin/settings", {
      daily_goal_weekday_min: 240,
    });
    expect(updated.json.settings.daily_goal_weekday_min).toBe(240);

    const bad = await call("PATCH", "/api/admin/settings", { day_boundary_hour: 9 });
    expect(bad.status).toBe(400);

    await call("PATCH", "/api/admin/settings", {
      univ_periods: [{ key: "all_day", label: "終日", start: "04:00", end: "03:59" }],
    });
    const reapplied = await call<{ updated_count: number }>(
      "POST",
      "/api/admin/settings/reapply-periods"
    );
    expect(reapplied.json.updated_count).toBeGreaterThan(0);
    expect(getDemoState().sessions.every((s) => s.univ_period === "all_day")).toBe(true);
  });

  it("returns 404 for endpoints the demo does not serve", async () => {
    const res = await call("POST", "/api/study/sync", {});
    expect(res.status).toBe(404);
  });
});
