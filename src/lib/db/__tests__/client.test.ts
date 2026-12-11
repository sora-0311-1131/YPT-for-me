import type postgres from "postgres";
import { afterEach, describe, expect, it } from "vitest";
import { getLifeosUserId, getSql, resetSqlForTests, withUserTransaction } from "../client";
import { createFakeDb } from "../fake-db";

const USER_ID = "36308b2c-0000-4000-8000-000000000001";

afterEach(() => {
  delete process.env.LIFEOS_USER_ID;
  delete process.env.LIFEOS_DATABASE_URL;
  resetSqlForTests();
});

describe("getLifeosUserId", () => {
  it("returns a trimmed UUID", () => {
    process.env.LIFEOS_USER_ID = ` ${USER_ID} `;
    expect(getLifeosUserId()).toBe(USER_ID);
  });

  it("throws when missing", () => {
    expect(() => getLifeosUserId()).toThrow(/LIFEOS_USER_ID/);
  });

  it("throws when not a UUID", () => {
    process.env.LIFEOS_USER_ID = "me";
    expect(() => getLifeosUserId()).toThrow(/UUID/);
  });
});

describe("getSql", () => {
  it("throws when LIFEOS_DATABASE_URL is missing", () => {
    expect(() => getSql()).toThrow(/LIFEOS_DATABASE_URL/);
  });
});

describe("withUserTransaction", () => {
  it("sets app.user_id transaction-locally before running the callback", async () => {
    const { sql, queries } = createFakeDb((q) =>
      q.text.startsWith("select count") ? [{ count: 24 }] : []
    );

    const result = await withUserTransaction(
      async (tx, userId) => {
        expect(userId).toBe(USER_ID);
        const rows = await tx`select count(*) from study_sessions`;
        return rows[0];
      },
      { sql: sql as unknown as postgres.Sql, userId: USER_ID }
    );

    expect(result).toEqual({ count: 24 });
    expect(queries[0]).toEqual({
      text: "select set_config('app.user_id', $1, true)",
      values: [USER_ID],
    });
    expect(queries[1].text).toBe("select count(*) from study_sessions");
  });

  it("falls back to LIFEOS_USER_ID", async () => {
    process.env.LIFEOS_USER_ID = USER_ID;
    const { sql, queries } = createFakeDb();
    await withUserTransaction(async () => null, { sql: sql as unknown as postgres.Sql });
    expect(queries[0].values).toEqual([USER_ID]);
  });

  it("propagates errors from the callback", async () => {
    const { sql } = createFakeDb();
    await expect(
      withUserTransaction(
        async () => {
          throw new Error("boom");
        },
        { sql: sql as unknown as postgres.Sql, userId: USER_ID }
      )
    ).rejects.toThrow("boom");
  });
});

describe("createFakeDb", () => {
  it("inlines nested fragments and renumbers placeholders", async () => {
    const { sql, queries } = createFakeDb();
    const filter = sql`and category_id = ${"cat-1"}`;
    await sql`select * from study_sessions where user_id = ${USER_ID} ${filter} limit ${10}`;
    expect(queries[0]).toEqual({
      text: "select * from study_sessions where user_id = $1 and category_id = $2 limit $3",
      values: [USER_ID, "cat-1", 10],
    });
  });

  it("records helper calls as a single inspectable placeholder", async () => {
    const { sql, queries } = createFakeDb();
    await sql`insert into study_categories ${sql({ name: "Math" }, "name")}`;
    expect(queries[0].text).toBe("insert into study_categories $1");
    expect(queries[0].values).toEqual([{ helper: [{ name: "Math" }, "name"] }]);
  });

  it("returns handler rows with a count", async () => {
    const { sql } = createFakeDb(() => [{ id: 1 }, { id: 2 }]);
    const rows = await sql`select id from study_spots`;
    expect(rows).toHaveLength(2);
    expect(rows.count).toBe(2);
  });
});
