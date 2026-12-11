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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  fn: (tx: postgres.TransactionSql, userId: string) => Promise<T>,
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
