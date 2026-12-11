import { auth } from "@repo/auth/server";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import { docsCorpusFailureReason } from "@/lib/docs-help/docs-corpus";
import { docsCorpus } from "@/lib/docs-help/docs-corpus-cache";

const HTTP_SERVICE_UNAVAILABLE = 503;

export async function GET(request: Request): Promise<Response> {
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }
  const requested = new URL(request.url).searchParams.get("path");
  if (requested === null || requested === "") {
    return new Response("Missing path", { status: 400 });
  }
  try {
    const page = docsCorpus().pages.find(
      (candidate) => candidate.path === requested
    );
    if (page === undefined) {
      return new Response("No such page", { status: 404 });
    }
    return NextResponse.json({ page });
  } catch (error) {
    log.error("docs-help page read failed", { error: parseError(error) });
    return NextResponse.json(
      { reason: docsCorpusFailureReason(error) },
      { status: HTTP_SERVICE_UNAVAILABLE }
    );
  }
}
