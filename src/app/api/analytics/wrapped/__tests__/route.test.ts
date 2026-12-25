import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetWrappedData = vi.fn();
const mockGetSupabaseAdmin = vi.fn(() => ({ fake: true }));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdmin: () => mockGetSupabaseAdmin(),
}));

vi.mock("@/lib/wrapped-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/wrapped-service")>(
    "@/lib/wrapped-service"
  );
  return {
    ...actual,
    getWrappedData: (...args: unknown[]) => mockGetWrappedData(...args),
  };
});

import { GET as getWrapped } from "../route";

const AUTH_HEADERS = { Authorization: "Bearer admin-secret" };

describe("GET /api/analytics/wrapped route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.API_SECRET = "admin-secret";
  });

  it("rejects unauthorized requests with 401", async () => {
    expect((await getWrapped(new Request("http://localhost/api/analytics/wrapped"))).status).toBe(401);
    expect(
      (
        await getWrapped(
          new Request("http://localhost/api/analytics/wrapped", {
            headers: { Authorization: "Bearer wrong" },
          })
        )
      ).status
    ).toBe(401);
  });

  it("validates year query parameter and returns wrapped data", async () => {
    expect(
      (await getWrapped(new Request("http://localhost/api/analytics/wrapped?year=2019", { headers: AUTH_HEADERS }))).status
    ).toBe(400);
    expect(
      (await getWrapped(new Request("http://localhost/api/analytics/wrapped?year=2101", { headers: AUTH_HEADERS }))).status
    ).toBe(400);
    expect(
      (await getWrapped(new Request("http://localhost/api/analytics/wrapped?year=abc", { headers: AUTH_HEADERS }))).status
    ).toBe(400);

    mockGetWrappedData.mockResolvedValueOnce({
      year: 2026,
      total_sec: 3600,
      total_sessions: 1,
    });

    const ok = await getWrapped(
      new Request("http://localhost/api/analytics/wrapped?year=2026", { headers: AUTH_HEADERS })
    );
    expect(ok.status).toBe(200);
    expect(mockGetWrappedData).toHaveBeenCalledWith({ fake: true }, 2026);
  });

  it("passes undefined year when omitted so service resolves logical year using day_boundary_hour", async () => {
    mockGetWrappedData.mockResolvedValueOnce({
      year: 2026,
      total_sec: 0,
      total_sessions: 0,
    });

    const ok = await getWrapped(
      new Request("http://localhost/api/analytics/wrapped", { headers: AUTH_HEADERS })
    );
    expect(ok.status).toBe(200);
    expect(mockGetWrappedData).toHaveBeenCalledWith({ fake: true }, undefined);
  });
});
