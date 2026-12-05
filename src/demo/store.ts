import type { SanitizedSessionRow } from "@/lib/dashboard-service";
import type { AppSettingsRow, CategoryRow, SpotRow, StudySessionRow } from "@/lib/types";
import { createSeed } from "./seed";

/**
 * Everything the demo screen reads and writes. Lives only in this browser tab's memory:
 * reloading the page starts again from the seed.
 */
export interface DemoState {
  settings: AppSettingsRow;
  categories: CategoryRow[];
  spots: SpotRow[];
  sessions: StudySessionRow[];
}

let state: DemoState | null = null;
let idSeq = 0;

export function getDemoState(): DemoState {
  if (!state) {
    state = createSeed(new Date());
  }
  return state;
}

/** Replaces the state with a fresh seed (used by tests; the screen resets by reloading). */
export function resetDemoState(now: Date = new Date()): DemoState {
  state = createSeed(now);
  return state;
}

export function newDemoId(prefix: string): string {
  idSeq += 1;
  return `${prefix}-new-${Date.now().toString(36)}-${idSeq}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function toSanitized(row: StudySessionRow): SanitizedSessionRow {
  return {
    id: row.id,
    category_id: row.category_id,
    location_label: row.location_label,
    weather_code: row.weather_code,
    temperature_c: row.temperature_c,
    pressure_hpa: row.pressure_hpa,
    pressure_diff_3h: row.pressure_diff_3h,
    pressure_diff_6h: row.pressure_diff_6h,
    day_type: row.day_type,
    univ_period: row.univ_period,
    started_at: row.started_at,
    ended_at: row.ended_at,
    duration_sec: row.duration_sec,
  };
}

export function categoryLookup(
  state: DemoState,
  categoryId: string
): Pick<CategoryRow, "name" | "color"> {
  const cat = state.categories.find((c) => c.id === categoryId);
  return cat ? { name: cat.name, color: cat.color } : { name: "Unknown", color: "#6B7280" };
}

export function findActiveSession(state: DemoState): StudySessionRow | null {
  return state.sessions.find((s) => s.ended_at === null) ?? null;
}
