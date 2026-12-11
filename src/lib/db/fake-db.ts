import type postgres from "postgres";

/**
 * Minimal in-memory stand-in for a postgres.js `sql` / transaction object,
 * for unit tests of code that takes a `Db`.
 *
 * - Tagged-template calls are recorded as `{ text, values }` with `$1, $2, …`
 *   placeholders and whitespace collapsed, then answered by `handler`.
 * - Nested queries/fragments (`sql\`... ${sql\`and x = ${v}\`}\``) are inlined
 *   and renumbered, as postgres.js does.
 * - `begin` / `savepoint` just call the callback with the same fake (no rollback).
 * - `sql.json(v)` becomes the placeholder value `{ json: v }`.
 * - Helper calls (`sql(obj, "col")`, `sql([1, 2])`) become one placeholder whose
 *   value is `{ helper: [args...] }`, so tests can inspect what was passed.
 */

export interface FakeQuery {
  text: string;
  values: unknown[];
}

export type FakeHandler = (query: FakeQuery) => unknown[] | Promise<unknown[]>;

export interface FakeDb {
  sql: postgres.TransactionSql;
  queries: FakeQuery[];
}

type Piece = { text: string; values: unknown[] };

class FakeFragment {
  constructor(readonly piece: Piece) {}
}

class FakePendingQuery extends FakeFragment implements PromiseLike<unknown[]> {
  private promise: Promise<unknown[]> | null = null;

  constructor(
    piece: Piece,
    private readonly run: (query: FakeQuery) => Promise<unknown[]>
  ) {
    super(piece);
  }

  then<TResult1 = unknown[], TResult2 = never>(
    onfulfilled?: ((value: unknown[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    if (!this.promise) {
      this.promise = this.run(finalize(this.piece));
    }
    return this.promise.then(onfulfilled, onrejected);
  }
}

function isTemplate(value: unknown): value is TemplateStringsArray {
  return Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, "raw");
}

function buildPiece(strings: TemplateStringsArray, args: unknown[]): Piece {
  let text = "";
  const values: unknown[] = [];
  strings.forEach((chunk, i) => {
    text += chunk;
    if (i >= args.length) return;
    const arg = args[i];
    if (arg instanceof FakeFragment) {
      // Inline nested fragment; placeholders are renumbered in finalize().
      text += arg.piece.text;
      values.push(...arg.piece.values);
    } else {
      text += "\u0000";
      values.push(arg);
    }
  });
  return { text, values };
}

function finalize(piece: Piece): FakeQuery {
  let n = 0;
  const text = piece.text.replace(/\u0000/g, () => `$${++n}`).replace(/\s+/g, " ").trim();
  return { text, values: piece.values };
}

export function createFakeDb(handler: FakeHandler = () => []): FakeDb {
  const queries: FakeQuery[] = [];

  const run = async (query: FakeQuery) => {
    queries.push(query);
    const rows = await handler(query);
    return Object.assign([...rows], { count: rows.length });
  };

  const sql = ((first: unknown, ...rest: unknown[]) => {
    if (isTemplate(first)) {
      return new FakePendingQuery(buildPiece(first, rest), run);
    }
    return new FakeFragment({ text: "\u0000", values: [{ helper: [first, ...rest] }] });
  }) as unknown as postgres.TransactionSql & {
    begin: (fn: (tx: postgres.TransactionSql) => Promise<unknown>) => Promise<unknown>;
  };

  Object.assign(sql, {
    begin: async (fn: (tx: postgres.TransactionSql) => Promise<unknown>) => fn(sql),
    // No real rollback: errors simply propagate, which is what callers observe.
    savepoint: async (fn: (tx: postgres.TransactionSql) => Promise<unknown>) => fn(sql),
    // Marks a jsonb parameter so tests can tell it apart from a Postgres array.
    json: (value: unknown) => ({ json: value }),
    unsafe: (text: string, values: unknown[] = []) =>
      new FakePendingQuery({ text: text.replace(/\$\d+/g, "\u0000"), values }, run),
  });

  return { sql, queries };
}
