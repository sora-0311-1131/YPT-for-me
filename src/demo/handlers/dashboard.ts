import { buildAnalyticsSummary } from "@/lib/analytics-service";
import { buildDashboardSummary } from "@/lib/dashboard-service";
import { parseOptionalString } from "@/lib/study-service";
import { error, json } from "../respond";
import { findActiveSession, getDemoState, toSanitized } from "../store";

/** GET /api/dashboard — same aggregation as production, fed from the in-memory sessions. */
export function getDashboard(request: Request): Response {
  const state = getDemoState();
  const url = new URL(request.url);

  const rawLimit = url.searchParams.get("limit");
  let limit = 50;
  if (rawLimit !== null) {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
      return error("limit query parameter must be an integer between 1 and 200.", 400);
    }
    limit = parsed;
  }

  const active = findActiveSession(state);
  const summary = buildDashboardSummary({
    sessions: state.sessions.map(toSanitized),
    activeRow: active ? toSanitized(active) : null,
    categories: state.categories,
    settings: state.settings,
    now: new Date(),
    filters: {
      category_id: parseOptionalString(url.searchParams.get("category_id")) ?? null,
      location: parseOptionalString(url.searchParams.get("location")) ?? null,
      date: parseOptionalString(url.searchParams.get("date")) ?? null,
      limit,
    },
  });
  return json(summary);
}

/** GET /api/analytics?days= */
export function getAnalytics(request: Request): Response {
  const state = getDemoState();
  const rawDays = new URL(request.url).searchParams.get("days");
  let days = 90;
  if (rawDays !== null) {
    const parsed = Number(rawDays);
    if (!Number.isInteger(parsed) || parsed < 7 || parsed > 365) {
      return error("days query parameter must be an integer between 7 and 365.", 400);
    }
    days = parsed;
  }

  return json(
    buildAnalyticsSummary({
      sessions: state.sessions.map(toSanitized),
      settings: state.settings,
      days,
      now: new Date(),
    })
  );
}
