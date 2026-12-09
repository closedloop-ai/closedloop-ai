import type { DocumentSlugMeta } from "@repo/api/src/types/document-slug-meta";
import { documentMetaService } from "@/app/documents/document-meta-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";

export const GET = withAnyAuth<
  DocumentSlugMeta,
  "/documents/by-slug/[slug]/meta"
>(async ({ user, clerkUserId, authMethod }, request, params) => {
  try {
    const { slug } = await params;
    const meta = await documentMetaService.findBySlug(
      slug,
      { organizationId: user.organizationId, clerkUserId, authMethod },
      request.nextUrl.searchParams.get("org")
    );
    if (!meta) {
      return notFoundResponse("Document");
    }
    return successResponse(meta);
  } catch (error) {
    return errorResponse("Failed to fetch document meta", error);
  }
});
