import { NextResponse } from "next/server";

/**
 * Demo build: the screen answers every `/api/...` call in the browser (src/demo), so the
 * server-side API is closed entirely. This deployment also has no Supabase credentials.
 */
export function middleware(): NextResponse {
  return NextResponse.json({ error: "Not available in the demo." }, { status: 404 });
}

export const config = {
  matcher: "/api/:path*",
};
