/**
 * Old YPT table → LifeOS table. Kept as a reference for the 18b–18d rewrites;
 * write the LifeOS names directly in SQL.
 *
 * Differences besides the name:
 * - Every LifeOS table has `user_id` (study_settings uses it as the primary
 *   key instead of the old singleton `id = 1`).
 * - study_sessions also has goal_id / project_id / task_id. They belong to
 *   LifeOS: ypt_app cannot insert or update them, so never list them in an
 *   INSERT or UPDATE.
 */
export const LIFEOS_TABLES = {
  app_settings: "study_settings",
  categories: "study_categories",
  spots: "study_spots",
  study_sessions: "study_sessions",
} as const;

/** Columns ypt_app must never write (LifeOS plan links and ownership). */
export const LIFEOS_ONLY_SESSION_COLUMNS = ["goal_id", "project_id", "task_id"] as const;
