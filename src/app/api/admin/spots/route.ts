import { NextResponse } from "next/server";
import { isValidSpotGroup, parseJsonObject } from "@/lib/admin-validation";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { parseSpotWifiSsids } from "@/lib/geo";
import { parseCoordinates, parseOptionalString } from "@/lib/study-service";
import { isUuid, pgErrorCode, trySavepoint } from "@/lib/db/client";
import { SPOT_COLUMNS } from "@/lib/db/columns";
import { withDb } from "@/lib/db/http";
import type { SpotRow, UnregisteredWifiSsidItem } from "@/lib/types";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  return withDb(async (tx) => {
    const spots = (await tx`
      select ${tx.unsafe(SPOT_COLUMNS)} from study_spots order by created_at asc
    `) as unknown as SpotRow[];
    const wifiSessions = await tx`
      select wifi_ssid, location_label, started_at
      from study_sessions
      where wifi_ssid is not null
      order by started_at desc
      limit 1000
    `;
    return NextResponse.json(buildSpotsResponse(spots, wifiSessions), { status: 200 });
  });
}

function buildSpotsResponse(
  spots: SpotRow[],
  wifiSessions: ReadonlyArray<Record<string, unknown>>
): { spots: SpotRow[]; unregistered_wifi_ssids: UnregisteredWifiSsidItem[] } {
  const registeredSsids = new Set<string>();
  for (const spot of spots) {
    for (const ssid of parseSpotWifiSsids(spot.wifi_ssid)) {
      registeredSsids.add(ssid);
    }
  }

  const unregisteredMap = new Map<string, UnregisteredWifiSsidItem>();
  for (const row of wifiSessions) {
    const ssid = typeof row.wifi_ssid === "string" ? row.wifi_ssid.trim() : "";
    if (!ssid || registeredSsids.has(ssid)) continue;
    const existing = unregisteredMap.get(ssid);
    if (existing) {
      existing.session_count += 1;
    } else {
      unregisteredMap.set(ssid, {
        ssid,
        session_count: 1,
        last_seen_at: row.started_at as string,
        last_location_label: (row.location_label as string) || "Other",
      });
    }
  }

  const unregistered_wifi_ssids = Array.from(unregisteredMap.values()).sort(
    (a, b) => b.session_count - a.session_count
  );

  return { spots, unregistered_wifi_ssids };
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

  const spotGroup = body.spot_group ?? "Other";
  if (!isValidSpotGroup(spotGroup)) {
    return NextResponse.json(
      { error: "spot_group must be one of Home, Univ, Cafe, Other." },
      { status: 400 }
    );
  }

  const coords = parseCoordinates(body.latitude, body.longitude);
  if (!coords.ok || coords.latitude === null || coords.longitude === null) {
    return NextResponse.json(
      { error: coords.ok ? "latitude and longitude are required." : coords.error },
      { status: 400 }
    );
  }

  const radiusM = body.radius_m === undefined ? 50 : Number(body.radius_m);
  if (!Number.isInteger(radiusM) || radiusM <= 0 || radiusM > 50_000) {
    return NextResponse.json(
      { error: "radius_m must be an integer between 1 and 50000." },
      { status: 400 }
    );
  }

  const wifiSsid = parseOptionalString(body.wifi_ssid) ?? null;

  const latitude = coords.latitude;
  const longitude = coords.longitude;
  return withDb(async (tx) => {
    const inserted = await trySavepoint(tx, async (sp) => {
      const [row] = await sp`
        insert into study_spots (user_id, name, spot_group, latitude, longitude, radius_m, wifi_ssid)
        values (
          current_setting('app.user_id', true)::uuid,
          ${name}, ${spotGroup as string}, ${latitude}, ${longitude}, ${radiusM}, ${wifiSsid}
        )
        returning ${sp.unsafe(SPOT_COLUMNS)}
      `;
      return row;
    });
    if (!inserted.ok) {
      if (pgErrorCode(inserted.error) === "23505") {
        return NextResponse.json({ error: "Spot name already exists." }, { status: 409 });
      }
      throw inserted.error;
    }
    return NextResponse.json({ spot: inserted.value }, { status: 201 });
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
  if (body.spot_group !== undefined) {
    if (!isValidSpotGroup(body.spot_group)) {
      return NextResponse.json(
        { error: "spot_group must be one of Home, Univ, Cafe, Other." },
        { status: 400 }
      );
    }
    updates.spot_group = body.spot_group;
  }
  if (body.latitude !== undefined || body.longitude !== undefined) {
    const coords = parseCoordinates(body.latitude, body.longitude);
    if (!coords.ok || coords.latitude === null || coords.longitude === null) {
      return NextResponse.json(
        { error: coords.ok ? "Both latitude and longitude are required." : coords.error },
        { status: 400 }
      );
    }
    updates.latitude = coords.latitude;
    updates.longitude = coords.longitude;
  }
  if (body.radius_m !== undefined) {
    const radiusM = Number(body.radius_m);
    if (!Number.isInteger(radiusM) || radiusM <= 0 || radiusM > 50_000) {
      return NextResponse.json(
        { error: "radius_m must be an integer between 1 and 50000." },
        { status: 400 }
      );
    }
    updates.radius_m = radiusM;
  }
  if (body.wifi_ssid !== undefined) {
    updates.wifi_ssid = parseOptionalString(body.wifi_ssid) ?? null;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No updatable fields provided." }, { status: 400 });
  }

  if (!isUuid(id)) {
    return NextResponse.json({ error: "Spot not found." }, { status: 404 });
  }

  return withDb(async (tx) => {
    // Column names come from the fixed keys above, never from the request.
    const updated = await trySavepoint(tx, async (sp) => {
      const [row] = await sp`
        update study_spots set ${sp(updates)}
        where id = ${id}
        returning ${sp.unsafe(SPOT_COLUMNS)}
      `;
      return row ?? null;
    });
    if (!updated.ok) {
      if (pgErrorCode(updated.error) === "23505") {
        return NextResponse.json({ error: "Spot name already exists." }, { status: 409 });
      }
      throw updated.error;
    }
    if (!updated.value) {
      return NextResponse.json({ error: "Spot not found." }, { status: 404 });
    }
    return NextResponse.json({ spot: updated.value }, { status: 200 });
  });
}

export async function DELETE(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const url = new URL(request.url);
  const id = parseOptionalString(url.searchParams.get("id"));
  if (!id) {
    return NextResponse.json({ error: "id query parameter is required." }, { status: 400 });
  }

  if (!isUuid(id)) {
    return NextResponse.json({ error: "Spot not found." }, { status: 404 });
  }

  return withDb(async (tx) => {
    const [deleted] = await tx`delete from study_spots where id = ${id} returning id`;
    if (!deleted) {
      return NextResponse.json({ error: "Spot not found." }, { status: 404 });
    }
    return NextResponse.json({ deleted_id: deleted.id }, { status: 200 });
  });
}
