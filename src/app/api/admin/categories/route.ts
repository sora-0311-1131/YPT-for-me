import { NextResponse } from "next/server";
import { isValidHexColor, parseJsonObject } from "@/lib/admin-validation";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { parseOptionalString } from "@/lib/study-service";
import { isUuid, pgErrorCode, trySavepoint } from "@/lib/db/client";
import { CATEGORY_COLUMNS } from "@/lib/db/columns";
import { withDb } from "@/lib/db/http";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  return withDb(async (tx) => {
    const categories = await tx`
      select ${tx.unsafe(CATEGORY_COLUMNS)}
      from study_categories
      order by sort_order asc, created_at asc
    `;
    return NextResponse.json({ categories }, { status: 200 });
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const parsed = await parseJsonObject(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const body = parsed.data;

  const name = parseOptionalString(body.name);
  if (!name) {
    return NextResponse.json({ error: "name is required." }, { status: 400 });
  }

  const color = body.color ?? "#3B82F6";
  if (!isValidHexColor(color)) {
    return NextResponse.json({ error: "color must be a valid #RRGGBB hex string." }, { status: 400 });
  }

  let sortOrder = 0;
  if (body.sort_order !== undefined) {
    if (typeof body.sort_order !== "number" || !Number.isInteger(body.sort_order)) {
      return NextResponse.json({ error: "sort_order must be an integer." }, { status: 400 });
    }
    sortOrder = body.sort_order;
  }

  return withDb(async (tx) => {
    const inserted = await trySavepoint(tx, async (sp) => {
      const [row] = await sp`
        insert into study_categories (user_id, name, color, sort_order)
        values (current_setting('app.user_id', true)::uuid, ${name}, ${color as string}, ${sortOrder})
        returning ${sp.unsafe(CATEGORY_COLUMNS)}
      `;
      return row;
    });
    if (!inserted.ok) {
      if (pgErrorCode(inserted.error) === "23505") {
        return NextResponse.json({ error: "Category name already exists." }, { status: 409 });
      }
      throw inserted.error;
    }
    return NextResponse.json({ category: inserted.value }, { status: 201 });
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

  const id = parseOptionalString(body.id);
  if (!id) {
    return NextResponse.json({ error: "id is required." }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = parseOptionalString(body.name);
    if (!name) {
      return NextResponse.json({ error: "name must be non-empty." }, { status: 400 });
    }
    updates.name = name;
  }
  if (body.color !== undefined) {
    if (!isValidHexColor(body.color)) {
      return NextResponse.json({ error: "color must be a valid #RRGGBB hex string." }, { status: 400 });
    }
    updates.color = body.color;
  }
  if (body.sort_order !== undefined) {
    if (typeof body.sort_order !== "number" || !Number.isInteger(body.sort_order)) {
      return NextResponse.json({ error: "sort_order must be an integer." }, { status: 400 });
    }
    updates.sort_order = body.sort_order;
  }
  if (body.is_archived !== undefined) {
    if (typeof body.is_archived !== "boolean") {
      return NextResponse.json({ error: "is_archived must be a boolean." }, { status: 400 });
    }
    updates.is_archived = body.is_archived;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No updatable fields provided." }, { status: 400 });
  }

  if (!isUuid(id)) {
    return NextResponse.json({ error: "Category not found." }, { status: 404 });
  }

  return withDb(async (tx) => {
    // Column names come from the fixed keys above, never from the request.
    const updated = await trySavepoint(tx, async (sp) => {
      const [row] = await sp`
        update study_categories set ${sp(updates)}
        where id = ${id}
        returning ${sp.unsafe(CATEGORY_COLUMNS)}
      `;
      return row ?? null;
    });
    if (!updated.ok) {
      if (pgErrorCode(updated.error) === "23505") {
        return NextResponse.json({ error: "Category name already exists." }, { status: 409 });
      }
      throw updated.error;
    }
    if (!updated.value) {
      return NextResponse.json({ error: "Category not found." }, { status: 404 });
    }
    return NextResponse.json({ category: updated.value }, { status: 200 });
  });
}
