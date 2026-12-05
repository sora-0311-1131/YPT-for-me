import {
  createCategory,
  createSpot,
  deleteSpot,
  getSettings,
  listCategories,
  listSpots,
  reapplyPeriods,
  reapplySpot,
  updateCategory,
  updateSettings,
  updateSpot,
} from "./handlers/catalog";
import { getAnalytics, getDashboard } from "./handlers/dashboard";
import { createSession, deleteSession, listSessions, updateSession } from "./handlers/sessions";
import { stopStudy, toggleStudy } from "./handlers/study";
import { error, json } from "./respond";

type Handler = (request: Request, params: string[]) => Response | Promise<Response>;

interface Route {
  method: string;
  pattern: RegExp;
  handler: Handler;
}

const ID = "([^/]+)";

/** Every endpoint the screen calls. Anything else gets a 404 (see `handleDemoRequest`). */
const ROUTES: Route[] = [
  // The demo is always "signed in"
  { method: "GET", pattern: /^\/api\/admin\/verify$/, handler: () => json({ authenticated: true }) },
  { method: "POST", pattern: /^\/api\/admin\/verify$/, handler: () => json({ authenticated: true }) },
  { method: "DELETE", pattern: /^\/api\/admin\/verify$/, handler: () => json({ authenticated: false }) },

  { method: "GET", pattern: /^\/api\/dashboard$/, handler: (req) => getDashboard(req) },
  { method: "GET", pattern: /^\/api\/analytics$/, handler: (req) => getAnalytics(req) },

  { method: "GET", pattern: /^\/api\/admin\/sessions$/, handler: (req) => listSessions(req) },
  { method: "POST", pattern: /^\/api\/admin\/sessions$/, handler: (req) => createSession(req) },
  {
    method: "PATCH",
    pattern: new RegExp(`^/api/admin/sessions/${ID}$`),
    handler: (req, [id]) => updateSession(req, id),
  },
  {
    method: "DELETE",
    pattern: new RegExp(`^/api/admin/sessions/${ID}$`),
    handler: (_req, [id]) => deleteSession(id),
  },

  { method: "GET", pattern: /^\/api\/admin\/categories$/, handler: () => listCategories() },
  { method: "POST", pattern: /^\/api\/admin\/categories$/, handler: (req) => createCategory(req) },
  { method: "PATCH", pattern: /^\/api\/admin\/categories$/, handler: (req) => updateCategory(req) },

  { method: "GET", pattern: /^\/api\/admin\/spots$/, handler: () => listSpots() },
  { method: "POST", pattern: /^\/api\/admin\/spots$/, handler: (req) => createSpot(req) },
  { method: "PATCH", pattern: /^\/api\/admin\/spots$/, handler: (req) => updateSpot(req) },
  { method: "DELETE", pattern: /^\/api\/admin\/spots$/, handler: (req) => deleteSpot(req) },
  {
    method: "POST",
    pattern: new RegExp(`^/api/admin/spots/${ID}/reapply$`),
    handler: (req, [id]) => reapplySpot(req, id),
  },

  { method: "GET", pattern: /^\/api\/admin\/settings$/, handler: () => getSettings() },
  { method: "PATCH", pattern: /^\/api\/admin\/settings$/, handler: (req) => updateSettings(req) },
  {
    method: "POST",
    pattern: /^\/api\/admin\/settings\/reapply-periods$/,
    handler: () => reapplyPeriods(),
  },

  { method: "POST", pattern: /^\/api\/study\/stop$/, handler: (req) => stopStudy(req) },
  { method: "POST", pattern: /^\/api\/study\/toggle$/, handler: (req) => toggleStudy(req) },
];

/** Answers a `/api/...` request entirely in the browser, as the production API would. */
export async function handleDemoRequest(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  const method = request.method.toUpperCase();

  for (const route of ROUTES) {
    if (route.method !== method) continue;
    const match = route.pattern.exec(pathname);
    if (!match) continue;
    try {
      const params = match.slice(1).map((p) => decodeURIComponent(p));
      return await route.handler(request, params);
    } catch (err) {
      console.error("[demo] handler failed", method, pathname, err);
      return error("Demo handler failed.", 500);
    }
  }

  console.warn("[demo] no demo handler for", method, pathname);
  return error("Not available in the demo.", 404);
}
