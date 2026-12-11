// Read-only connectivity check for the LifeOS database as ypt_app.
//
//   npm run db:check            (reads LIFEOS_DATABASE_URL / LIFEOS_USER_ID from .env.local)
//
// Prints row counts visible to ypt_app and confirms that a non-study table is
// refused. Writes nothing.
import postgres from "postgres";

const url = process.env.LIFEOS_DATABASE_URL?.trim();
const userId = process.env.LIFEOS_USER_ID?.trim();
if (!url || !userId) {
  console.error("Set LIFEOS_DATABASE_URL and LIFEOS_USER_ID (e.g. in .env.local).");
  process.exit(1);
}

const sql = postgres(url, { prepare: false, max: 1, connect_timeout: 10, ssl: "require" });
let failed = false;

try {
  const [who] = await sql`select current_user`;
  console.log(`connected as: ${who.current_user}`);
  if (who.current_user !== "ypt_app") {
    console.error("NG: expected to connect as ypt_app (check the user name in the URL: ypt_app.<project-ref>).");
    failed = true;
  }

  const counts = await sql.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${userId}, true)`;
    const [row] = await tx`
      select
        (select count(*)::int from study_settings) as settings,
        (select count(*)::int from study_categories) as categories,
        (select count(*)::int from study_spots) as spots,
        (select count(*)::int from study_sessions) as sessions
    `;
    return row;
  });
  console.log("visible rows:", counts);

  try {
    await sql`select 1 from goals limit 1`;
    console.error("NG: ypt_app could read goals (expected permission denied).");
    failed = true;
  } catch (error) {
    console.log(`goals refused as expected: ${error.message}`);
  }
} catch (error) {
  console.error(`NG: ${error.message}`);
  failed = true;
} finally {
  await sql.end({ timeout: 5 });
}

console.log(failed ? "\nCHECK FAILED" : "\nCHECK OK");
process.exit(failed ? 1 : 0);
