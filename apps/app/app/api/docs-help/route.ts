import { auth } from "@repo/auth/server";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import { docsCorpusFailureReason } from "@/lib/docs-help/docs-corpus";
import { docsCorpus } from "@/lib/docs-help/docs-corpus-cache";

const HTTP_SERVICE_UNAVAILABLE = 503;

export async function GET(): Promise<Response> {
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    return NextResponse.json({ navGroups: docsCorpus().navGroups });
  } catch (error) {
    log.error("docs-help nav read failed", { error: parseError(error) });
    return NextResponse.json(
      { reason: docsCorpusFailureReason(error) },
      { status: HTTP_SERVICE_UNAVAILABLE }
    );
  }
}
