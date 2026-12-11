import type { Tx } from "./db/client";
import {
  parseCoordinates,
  parseOccurredAt,
  parseOptionalString,
  resolveCategory,
  startStudySession,
  stopStudySession,
} from "./study-service";
import type { StudySessionRow } from "./types";

export const MAX_SYNC_EVENTS = 100;
const WEATHER_FRESHNESS_MS = 30 * 60 * 1000;

export interface SyncStartEvent {
  client_event_id: string;
  type: "start";
  category_id: string | null;
  category_name: string | null;
  memo: string | null;
  tag_id: string | null;
  wifi_ssid: string | null;
  latitude: number | null;
  longitude: number | null;
  occurred_at: Date;
}

export interface SyncStopEvent {
  client_event_id: string;
  type: "stop";
  occurred_at: Date;
}

export type SyncEvent = SyncStartEvent | SyncStopEvent;

export interface SyncEventResult {
  client_event_id: string;
  type: "start" | "stop";
  outcome:
    | "applied"
    | "already_exists"
    | "applied_with_conflict_close"
    | "skipped_no_active"
    | "error";
  session_id?: string;
  closed_conflict_session_id?: string;
  error?: string;
}

export interface SyncStudyResponse {
  processed_event_ids: string[];
  results: SyncEventResult[];
}

export function parseSyncEvents(
  rawEvents: unknown
): { ok: true; events: SyncEvent[] } | { ok: false; error: string } {
  if (!Array.isArray(rawEvents)) {
    return { ok: false, error: "events must be an array." };
  }
  if (rawEvents.length > MAX_SYNC_EVENTS) {
    return { ok: false, error: `At most ${MAX_SYNC_EVENTS} events can be synced per request.` };
  }

  const parsed: SyncEvent[] = [];

  for (let i = 0; i < rawEvents.length; i += 1) {
    const item = rawEvents[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: `events[${i}] must be an object.` };
    }
    const obj = item as Record<string, unknown>;
    const clientEventId = parseOptionalString(obj.client_event_id);
    if (!clientEventId) {
      return { ok: false, error: `events[${i}].client_event_id is required.` };
    }

    if (obj.occurred_at === undefined || obj.occurred_at === null || obj.occurred_at === "") {
      return { ok: false, error: `events[${i}].occurred_at is required.` };
    }
    const occurred = parseOccurredAt(obj.occurred_at);
    if (!occurred.ok) {
      return { ok: false, error: `events[${i}]: ${occurred.error}` };
    }

    if (obj.type === "start") {
      const categoryId = parseOptionalString(obj.category_id) ?? null;
      const categoryName = parseOptionalString(obj.category_name) ?? null;
      if (!categoryId && !categoryName) {
        return {
          ok: false,
          error: `events[${i}] requires category_id or category_name for start events.`,
        };
      }
      const coords = parseCoordinates(obj.latitude, obj.longitude);
      if (!coords.ok) {
        return { ok: false, error: `events[${i}]: ${coords.error}` };
      }
      parsed.push({
        client_event_id: clientEventId,
        type: "start",
        category_id: categoryId,
        category_name: categoryName,
        memo: parseOptionalString(obj.memo) ?? null,
        tag_id: parseOptionalString(obj.tag_id) ?? null,
        wifi_ssid: parseOptionalString(obj.wifi_ssid) ?? null,
        latitude: coords.latitude,
        longitude: coords.longitude,
        occurred_at: occurred.date,
      });
    } else if (obj.type === "stop") {
      parsed.push({
        client_event_id: clientEventId,
        type: "stop",
        occurred_at: occurred.date,
      });
    } else {
      return { ok: false, error: `events[${i}].type must be "start" or "stop".` };
    }
  }

  return { ok: true, events: parsed };
}

/** Thrown inside an event's savepoint to roll back that event and report an error. */
class EventFailed extends Error {}

type StartOutcome = Pick<SyncEventResult, "outcome" | "session_id" | "closed_conflict_session_id">;

async function applyStartEvent(tx: Tx, event: SyncStartEvent, now: Date): Promise<StartOutcome> {
  // Pre-check idempotency before touching any active session
  const [existingStart] = await tx`
    select id from study_sessions where start_event_id = ${event.client_event_id} limit 1
  `;
  if (existingStart) {
    return { outcome: "already_exists", session_id: existingStart.id };
  }

  // Validate that the target category actually exists BEFORE touching any active session
  const category = await resolveCategory(tx, {
    category_id: event.category_id,
    category_name: event.category_name,
  });
  if (!category) {
    throw new EventFailed("Valid category_id or category_name is required.");
  }

  // Auto-close an already-active session with needs_review = true
  let closedConflictSessionId: string | undefined;
  const [activeRow] = await tx`
    select id, started_at from study_sessions where ended_at is null limit 1
  `;
  if (activeRow) {
    const prev = activeRow as Pick<StudySessionRow, "id" | "started_at">;
    const prevStartMs = new Date(prev.started_at).getTime();
    const closeMs = Math.max(prevStartMs, event.occurred_at.getTime());
    const durationSec = Math.round((closeMs - prevStartMs) / 1000);

    await tx`
      update study_sessions
      set ended_at = ${new Date(closeMs).toISOString()},
          duration_sec = ${durationSec},
          needs_review = true
      where id = ${prev.id}
        and ended_at is null
    `;
    closedConflictSessionId = prev.id;
  }

  const ageMs = now.getTime() - event.occurred_at.getTime();
  const skipWeather = ageMs > WEATHER_FRESHNESS_MS || ageMs < -WEATHER_FRESHNESS_MS;

  const startResult = await startStudySession(tx, {
    client_event_id: event.client_event_id,
    category_id: category.id,
    category_name: category.name,
    memo: event.memo,
    tag_id: event.tag_id,
    wifi_ssid: event.wifi_ssid,
    latitude: event.latitude,
    longitude: event.longitude,
    occurred_at: event.occurred_at,
    skip_weather: skipWeather,
  });

  if (!startResult.ok) {
    // Rolls back the auto-close too, so active tracking is preserved on start failure
    throw new EventFailed(startResult.error);
  }

  return {
    outcome: startResult.data.already_exists
      ? "already_exists"
      : closedConflictSessionId
        ? "applied_with_conflict_close"
        : "applied",
    session_id: startResult.data.session_id,
    ...(closedConflictSessionId ? { closed_conflict_session_id: closedConflictSessionId } : {}),
  };
}

/**
 * Applies queued offline events in chronological order (`occurred_at` ascending;
 * on equal timestamps, `stop` runs before `start`).
 * - Idempotent via `start_event_id` / `stop_event_id`.
 * - If a `start` arrives while another session is active, automatically closes the
 *   previous active session with `needs_review = true` so recording never stalls.
 * - Skips current-weather lookup for historical events older than 30 minutes.
 * - Each event runs in its own savepoint: a failing event is rolled back on its
 *   own (including any auto-close) and the rest of the batch continues.
 */
export async function syncStudyEvents(
  tx: Tx,
  events: SyncEvent[],
  now: Date = new Date()
): Promise<SyncStudyResponse> {
  const ordered = [...events].sort((a, b) => {
    const diff = a.occurred_at.getTime() - b.occurred_at.getTime();
    if (diff !== 0) return diff;
    if (a.type === b.type) return 0;
    return a.type === "stop" ? -1 : 1;
  });

  const processed_event_ids: string[] = [];
  const results: SyncEventResult[] = [];

  for (const event of ordered) {
    if (event.type === "start") {
      try {
        const applied = (await tx.savepoint((sp) => applyStartEvent(sp, event, now))) as StartOutcome;
        processed_event_ids.push(event.client_event_id);
        results.push({ client_event_id: event.client_event_id, type: "start", ...applied });
      } catch (error) {
        results.push({
          client_event_id: event.client_event_id,
          type: "start",
          outcome: "error",
          error: error instanceof EventFailed ? error.message : "Failed to apply start event.",
        });
      }
      continue;
    }

    let stopResult: Awaited<ReturnType<typeof stopStudySession>>;
    try {
      stopResult = (await tx.savepoint((sp) =>
        stopStudySession(sp, {
          client_event_id: event.client_event_id,
          occurred_at: event.occurred_at,
        })
      )) as Awaited<ReturnType<typeof stopStudySession>>;
    } catch {
      stopResult = { ok: false, status: 500, error: "Failed to apply stop event." };
    }

    if (stopResult.ok) {
      processed_event_ids.push(event.client_event_id);
      results.push({
        client_event_id: event.client_event_id,
        type: "stop",
        outcome: stopResult.data.already_exists ? "already_exists" : "applied",
        session_id: stopResult.data.session_id,
      });
    } else if (stopResult.status === 404) {
      // No active session left (e.g. already stopped manually) -> mark processed so queue clears
      processed_event_ids.push(event.client_event_id);
      results.push({
        client_event_id: event.client_event_id,
        type: "stop",
        outcome: "skipped_no_active",
      });
    } else {
      results.push({
        client_event_id: event.client_event_id,
        type: "stop",
        outcome: "error",
        error: stopResult.error,
      });
    }
  }

  return { processed_event_ids, results };
}
