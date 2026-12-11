import { NextResponse } from "next/server";
import { isAuthorizedRequest, unauthorizedResponse } from "@/lib/auth";
import { getStudyStatus } from "@/lib/study-service";
import { withUserTransaction } from "@/lib/db/client";
import { dbErrorResponse } from "@/lib/db/http";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  let result: Awaited<ReturnType<typeof getStudyStatus>>;
  try {
    result = await withUserTransaction((tx) => getStudyStatus(tx));
  } catch (error) {
    return dbErrorResponse(error);
  }

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json(result.data, { status: 200 });
}
