/**
 * Explicit column lists for the LifeOS study tables, matching the row types in
 * `@/lib/types`. `user_id` and the LifeOS-only plan links (`goal_id`,
 * `project_id`, `task_id`) are deliberately left out so API responses keep the
 * same shape as before the move to the LifeOS database.
 */
export const CATEGORY_COLUMNS = "id, name, color, sort_order, is_archived, created_at";

export const SPOT_COLUMNS =
  "id, name, spot_group, latitude, longitude, radius_m, wifi_ssid, created_at";

export const SESSION_COLUMNS = `id, category_id, spot_id, location_label, memo, tag_id, wifi_ssid,
  latitude, longitude, weather_code, temperature_c, pressure_hpa, pressure_diff_3h,
  pressure_diff_6h, day_type, univ_period, needs_review, start_event_id, stop_event_id,
  started_at, ended_at, duration_sec, created_at`;

export const SETTINGS_COLUMNS = `day_boundary_hour, streak_min_minutes, daily_goal_weekday_min,
  daily_goal_weekend_min, long_session_warn_min, univ_periods, updated_at`;
