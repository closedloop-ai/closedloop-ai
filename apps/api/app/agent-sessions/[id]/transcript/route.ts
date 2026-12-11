import {
  TRANSCRIPT_ACCESS_FILE_KEY_PARAM,
  type TranscriptAccessResponse,
  transcriptFileKeySchema,
} from "@repo/api/src/types/desktop-transcripts";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  type IdRouteParams,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { transcriptReadService } from "../../transcript-read-service";

export const GET = withAnyAuth<
  TranscriptAccessResponse,
  "/agent-sessions/[id]/transcript"
>(async ({ user }, request, params) => {
  const { id } = (await params) as Awaited<IdRouteParams["params"]>;
  if (!isUuid(id)) {
    return notFoundResponse("Agent session");
  }
  const requestedFileKey = transcriptFileKeySchema.safeParse(
    request.nextUrl.searchParams.get(TRANSCRIPT_ACCESS_FILE_KEY_PARAM)
  );
  const access = await transcriptReadService.findTranscriptAccess({
    id,
    organizationId: user.organizationId,
    ...(requestedFileKey.success ? { fileKey: requestedFileKey.data } : {}),
  });

  if (!access) {
    return notFoundResponse("Agent session");
  }

  return successResponse(access);
});
