import { NextResponse } from "next/server";

/**
 * 500 response for an unexpected database error (connection failure, timeout,
 * constraint the service does not handle). Details go to the server log only.
 */
export function dbErrorResponse(error: unknown): NextResponse {
  console.error("[db] unexpected database error", error);
  return NextResponse.json({ error: "Database error." }, { status: 500 });
}
