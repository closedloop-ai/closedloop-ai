import { auth } from "@repo/auth/server";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import { docsCorpusFailureReason } from "@/lib/docs-help/docs-corpus";
import { docsCorpus } from "@/lib/docs-help/docs-corpus-cache";
import { searchDocsCorpus } from "@/lib/docs-help/docs-search";

const HTTP_SERVICE_UNAVAILABLE = 503;

export async function GET(request: Request): Promise<Response> {
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }
  const query = new URL(request.url).searchParams.get("q") ?? "";
  try {
    return NextResponse.json({
      hits: searchDocsCorpus(docsCorpus().pages, query),
    });
  } catch (error) {
    log.error("docs-help search failed", { error: parseError(error) });
    return NextResponse.json(
      { reason: docsCorpusFailureReason(error) },
      { status: HTTP_SERVICE_UNAVAILABLE }
    );
  }
}
