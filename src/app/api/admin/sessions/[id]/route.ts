import { NextResponse } from "next/server";
import { parseJsonObject } from "@/lib/admin-validation";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { isUuid, pgErrorCode, trySavepoint } from "@/lib/db/client";
import { SESSION_COLUMNS } from "@/lib/db/columns";
import { withDb } from "@/lib/db/http";
import { getAppSettings, parseOccurredAt, parseOptionalString } from "@/lib/study-service";
import { getDayType, getUnivPeriod } from "@/lib/time";
import { toAdminSessionDto, type StudySessionRow } from "@/lib/types";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const body = parsed.data;

  if (!isUuid(id)) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }

  return withDb(async (tx) => {
    const [existing] = await tx`
      select ${tx.unsafe(SESSION_COLUMNS)} from study_sessions where id = ${id}
    `;
    if (!existing) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }

    const current = existing as unknown as StudySessionRow;
    const updates: Record<string, unknown> = {};

    let nextStartedAt = new Date(current.started_at);
    let nextEndedAt: Date | null = current.ended_at ? new Date(current.ended_at) : null;

    if (body.started_at !== undefined) {
      if (typeof body.started_at !== "string" || body.started_at.trim().length === 0) {
        return NextResponse.json(
          { error: "started_at must be a non-empty ISO 8601 timestamp string." },
          { status: 400 }
        );
      }
      const res = parseOccurredAt(body.started_at);
      if (!res.ok) {
        return NextResponse.json({ error: `started_at: ${res.error}` }, { status: 400 });
      }
      nextStartedAt = res.date;
      updates.started_at = nextStartedAt.toISOString();

      const settings = await getAppSettings(tx);
      updates.day_type = getDayType(nextStartedAt, settings.day_boundary_hour);
      updates.univ_period = getUnivPeriod(nextStartedAt, settings.univ_periods);
    }

    if (body.ended_at !== undefined) {
      if (body.ended_at === null) {
        nextEndedAt = null;
        updates.ended_at = null;
        updates.duration_sec = null;
      } else {
        if (typeof body.ended_at !== "string" || body.ended_at.trim().length === 0) {
          return NextResponse.json(
            { error: "ended_at must be null or a non-empty ISO 8601 timestamp string." },
            { status: 400 }
          );
        }
        const res = parseOccurredAt(body.ended_at);
        if (!res.ok) {
          return NextResponse.json({ error: `ended_at: ${res.error}` }, { status: 400 });
        }
        nextEndedAt = res.date;
        updates.ended_at = nextEndedAt.toISOString();
      }
    }

    if (nextEndedAt !== null) {
      if (nextEndedAt.getTime() < nextStartedAt.getTime()) {
        return NextResponse.json({ error: "ended_at must be >= started_at." }, { status: 400 });
      }
      if (body.started_at !== undefined || body.ended_at !== undefined) {
        updates.duration_sec = Math.round((nextEndedAt.getTime() - nextStartedAt.getTime()) / 1000);
      }
    }

    if (body.category_id !== undefined) {
      const categoryId = parseOptionalString(body.category_id);
      if (!categoryId) {
        return NextResponse.json({ error: "category_id must be a non-empty string." }, { status: 400 });
      }
      const [cat] = isUuid(categoryId)
        ? await tx`select id from study_categories where id = ${categoryId}`
        : [];
      if (!cat) {
        return NextResponse.json({ error: "Category not found." }, { status: 404 });
      }
      updates.category_id = categoryId;
    }

    if (body.spot_id !== undefined) {
      if (body.spot_id === null || body.spot_id === "") {
        updates.spot_id = null;
        if (body.location_label === undefined) {
          updates.location_label = "Other";
        }
      } else {
        const spotId = parseOptionalString(body.spot_id);
        if (!spotId) {
          return NextResponse.json({ error: "Invalid spot_id." }, { status: 400 });
        }
        const [spot] = isUuid(spotId)
          ? await tx`select id, name from study_spots where id = ${spotId}`
          : [];
        if (!spot) {
          return NextResponse.json({ error: "Spot not found." }, { status: 404 });
        }
        updates.spot_id = spot.id;
        updates.location_label = spot.name;
      }
    }

    if (body.location_label !== undefined) {
      const label = parseOptionalString(body.location_label);
      if (!label) {
        return NextResponse.json({ error: "location_label must be non-empty." }, { status: 400 });
      }
      updates.location_label = label;
    }

    if (body.memo !== undefined) {
      updates.memo = parseOptionalString(body.memo) ?? null;
    }

    if (body.needs_review !== undefined) {
      if (typeof body.needs_review !== "boolean") {
        return NextResponse.json({ error: "needs_review must be a boolean." }, { status: 400 });
      }
      updates.needs_review = body.needs_review;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No updatable fields provided." }, { status: 400 });
    }

    // Column names come from the fixed keys above, never from the request.
    const updated = await trySavepoint(tx, async (sp) => {
      const [row] = await sp`
        update study_sessions set ${sp(updates)}
        where id = ${id}
        returning ${sp.unsafe(SESSION_COLUMNS)}
      `;
      return row;
    });
    if (!updated.ok) {
      if (pgErrorCode(updated.error) === "23505") {
        return NextResponse.json(
          { error: "Cannot reopen session while another session is active." },
          { status: 409 }
        );
      }
      throw updated.error;
    }
    if (!updated.value) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }

    const updatedRow = updated.value as unknown as StudySessionRow;
    const [cat] = (await tx`
      select name, color from study_categories where id = ${updatedRow.category_id}
    `) as unknown as Array<{ name: string; color: string }>;

    return NextResponse.json(
      { session: toAdminSessionDto(updatedRow, cat ?? { name: "Unknown", color: "#6B7280" }) },
      { status: 200 }
    );
  });
}

export async function DELETE(request: Request, context: RouteContext): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }

  return withDb(async (tx) => {
    const [deleted] = await tx`delete from study_sessions where id = ${id} returning id`;
    if (!deleted) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }
    return NextResponse.json({ deleted_id: deleted.id }, { status: 200 });
  });
}
