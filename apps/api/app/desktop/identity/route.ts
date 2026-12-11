import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { desktopIdentityService } from "./service";

export const GET = withAnyAuth<DesktopIdentity>(async ({ user }) => {
  try {
    const identity = await desktopIdentityService.get(
      user.id,
      user.organizationId
    );
    if (!identity) {
      return notFoundResponse("User");
    }
    return successResponse(identity);
  } catch (error) {
    return errorResponse("Failed to fetch identity", error);
  }
});
