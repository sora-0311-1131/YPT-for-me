import { NextResponse } from "next/server";
import { parseJsonObject, validateUnivPeriods } from "@/lib/admin-validation";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { SETTINGS_COLUMNS } from "@/lib/db/columns";
import { withDb } from "@/lib/db/http";
import { DEFAULT_APP_SETTINGS, getAppSettings } from "@/lib/study-service";
import type { AppSettingsRow } from "@/lib/types";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  return withDb(async (tx) => {
    const settings = await getAppSettings(tx);
    return NextResponse.json({ settings }, { status: 200 });
  });
}

export async function PATCH(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const parsed = await parseJsonObject(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const body = parsed.data;
  const updates: Record<string, unknown> = {};

  if (body.day_boundary_hour !== undefined) {
    if (
      typeof body.day_boundary_hour !== "number" ||
      !Number.isInteger(body.day_boundary_hour) ||
      body.day_boundary_hour < 0 ||
      body.day_boundary_hour > 6
    ) {
      return NextResponse.json(
        { error: "day_boundary_hour must be an integer between 0 and 6." },
        { status: 400 }
      );
    }
    updates.day_boundary_hour = body.day_boundary_hour;
  }

  if (body.streak_min_minutes !== undefined) {
    if (
      typeof body.streak_min_minutes !== "number" ||
      !Number.isInteger(body.streak_min_minutes) ||
      body.streak_min_minutes < 0 ||
      body.streak_min_minutes > 1440
    ) {
      return NextResponse.json(
        { error: "streak_min_minutes must be an integer between 0 and 1440." },
        { status: 400 }
      );
    }
    updates.streak_min_minutes = body.streak_min_minutes;
  }

  if (body.daily_goal_weekday_min !== undefined) {
    if (
      typeof body.daily_goal_weekday_min !== "number" ||
      !Number.isInteger(body.daily_goal_weekday_min) ||
      body.daily_goal_weekday_min <= 0 ||
      body.daily_goal_weekday_min > 1440
    ) {
      return NextResponse.json(
        { error: "daily_goal_weekday_min must be an integer between 1 and 1440." },
        { status: 400 }
      );
    }
    updates.daily_goal_weekday_min = body.daily_goal_weekday_min;
  }

  if (body.daily_goal_weekend_min !== undefined) {
    if (
      typeof body.daily_goal_weekend_min !== "number" ||
      !Number.isInteger(body.daily_goal_weekend_min) ||
      body.daily_goal_weekend_min <= 0 ||
      body.daily_goal_weekend_min > 1440
    ) {
      return NextResponse.json(
        { error: "daily_goal_weekend_min must be an integer between 1 and 1440." },
        { status: 400 }
      );
    }
    updates.daily_goal_weekend_min = body.daily_goal_weekend_min;
  }

  if (body.long_session_warn_min !== undefined) {
    if (
      typeof body.long_session_warn_min !== "number" ||
      !Number.isInteger(body.long_session_warn_min) ||
      body.long_session_warn_min <= 0 ||
      body.long_session_warn_min > 2880
    ) {
      return NextResponse.json(
        { error: "long_session_warn_min must be an integer between 1 and 2880." },
        { status: 400 }
      );
    }
    updates.long_session_warn_min = body.long_session_warn_min;
  }

  if (body.univ_periods !== undefined) {
    const periodsRes = validateUnivPeriods(body.univ_periods);
    if (!periodsRes.ok) {
      return NextResponse.json({ error: periodsRes.error }, { status: 400 });
    }
    updates.univ_periods = periodsRes.periods;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No updatable fields provided." }, { status: 400 });
  }

  return withDb(async (tx) => {
    // The user may not have a settings row yet: merge onto the current values
    // (or the defaults) and upsert the whole row.
    const next = { ...(await getAppSettings(tx)), ...updates } as AppSettingsRow;
    const [row] = await tx`
      insert into study_settings (
        user_id, day_boundary_hour, streak_min_minutes, daily_goal_weekday_min,
        daily_goal_weekend_min, long_session_warn_min, univ_periods
      ) values (
        current_setting('app.user_id', true)::uuid,
        ${next.day_boundary_hour},
        ${next.streak_min_minutes},
        ${next.daily_goal_weekday_min},
        ${next.daily_goal_weekend_min},
        ${next.long_session_warn_min},
        ${tx.json(next.univ_periods as unknown as Parameters<typeof tx.json>[0])}
      )
      on conflict (user_id) do update set
        day_boundary_hour = excluded.day_boundary_hour,
        streak_min_minutes = excluded.streak_min_minutes,
        daily_goal_weekday_min = excluded.daily_goal_weekday_min,
        daily_goal_weekend_min = excluded.daily_goal_weekend_min,
        long_session_warn_min = excluded.long_session_warn_min,
        univ_periods = excluded.univ_periods
      returning ${tx.unsafe(SETTINGS_COLUMNS)}
    `;
    return NextResponse.json(
      { settings: { id: DEFAULT_APP_SETTINGS.id, ...row } },
      { status: 200 }
    );
  });
}
