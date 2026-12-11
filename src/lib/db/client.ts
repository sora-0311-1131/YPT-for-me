import postgres from "postgres";

/**
 * Server-only Postgres access to the LifeOS database as the restricted
 * `ypt_app` role (see LifeOS docs/study/design.md §8.3).
 *
 * - `ypt_app` can only touch study_settings / study_categories / study_spots /
 *   study_sessions, and RLS limits every row to `current_setting('app.user_id')`.
 * - Connect through the Supabase pooler (Supavisor) in transaction mode
 *   (port 6543), so prepared statements are disabled.
 * - Never import this from Client Components: LIFEOS_DATABASE_URL contains the
 *   ypt_app password and has no NEXT_PUBLIC_ prefix.
 */

export type Db = postgres.Sql | postgres.TransactionSql;

/** A user-scoped transaction from `withUserTransaction`. Services take this. */
export type Tx = postgres.TransactionSql;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Guard user input before comparing it to a uuid column (invalid text would raise 22P02). */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Postgres error code (e.g. "23505") of a thrown postgres.js error, if any. */
export function pgErrorCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/**
 * Runs `fn` in a savepoint. A failing statement inside a transaction aborts the
 * whole transaction, so any query whose error we want to handle and continue
 * after (e.g. unique violations on idempotency keys) must run through this.
 */
export async function trySavepoint<T>(
  tx: Tx,
  fn: (sp: Tx) => Promise<T>
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    const value = (await tx.savepoint(fn)) as T;
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error };
  }
}

const TIMESTAMPTZ_OID = 1184;

let cachedSql: postgres.Sql | null = null;

export function getLifeosUserId(): string {
  const userId = process.env.LIFEOS_USER_ID?.trim();
  if (!userId) {
    throw new Error("Missing LIFEOS_USER_ID environment variable.");
  }
  if (!UUID_RE.test(userId)) {
    throw new Error("LIFEOS_USER_ID must be a UUID.");
  }
  return userId;
}

export function getSql(): postgres.Sql {
  if (cachedSql) {
    return cachedSql;
  }

  const url = process.env.LIFEOS_DATABASE_URL?.trim();
  if (!url) {
    throw new Error("Missing LIFEOS_DATABASE_URL environment variable.");
  }

  cachedSql = postgres(url, {
    prepare: false, // required by Supavisor transaction mode
    max: 3, // serverless: keep the per-instance pool small
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: "require",
    types: {
      // Return timestamptz as ISO 8601 strings (what the app and its API
      // responses used with supabase-js) instead of Date objects.
      timestamptz: {
        to: TIMESTAMPTZ_OID,
        from: [TIMESTAMPTZ_OID],
        serialize: (value: unknown) =>
          value instanceof Date ? value.toISOString() : String(value),
        parse: (value: string) => new Date(value).toISOString(),
      },
    },
  });

  return cachedSql;
}

/**
 * Runs `fn` in one transaction scoped to the LifeOS user.
 *
 * `set_config('app.user_id', ..., true)` is transaction-local, which is what
 * makes it safe on a pooled connection. Every query against the study tables
 * must go through this helper; outside it, RLS returns no rows.
 */
export async function withUserTransaction<T>(
  fn: (tx: Tx, userId: string) => Promise<T>,
  options: { sql?: postgres.Sql; userId?: string } = {}
): Promise<T> {
  const sql = options.sql ?? getSql();
  const userId = options.userId ?? getLifeosUserId();

  const result = await sql.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${userId}, true)`;
    return fn(tx, userId);
  });

  return result as T;
}

/** Test-only: drop the cached pool so env changes take effect. */
export function resetSqlForTests(): void {
  cachedSql = null;
}

/**
 * Splits ids for `where id in ${sql(ids)}` so one statement never carries too
 * many bind parameters. (A plain JS array is not a valid postgres.js parameter.)
 */
export function chunk<T>(items: T[], size = 1000): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
