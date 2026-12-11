import { NextResponse } from "next/server";
import { withUserTransaction, type Tx } from "./client";

/**
 * 500 response for an unexpected database error (connection failure, timeout,
 * constraint the service does not handle). Details go to the server log only.
 */
export function dbErrorResponse(error: unknown): NextResponse {
  console.error("[db] unexpected database error", error);
  return NextResponse.json({ error: "Database error." }, { status: 500 });
}

/**
 * Runs a route handler body in one LifeOS user transaction and turns an
 * unexpected database error into a 500. Responses returned from `fn` (including
 * 4xx) commit the transaction; throwing rolls it back.
 */
export async function withDb(fn: (tx: Tx) => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await withUserTransaction((tx) => fn(tx));
  } catch (error) {
    return dbErrorResponse(error);
  }
}
