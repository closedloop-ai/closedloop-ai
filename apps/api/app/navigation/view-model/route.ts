import {
  NAVIGATION_DESTINATION_LIMIT,
  type NavigationViewModel,
} from "@repo/api/src/types/navigation-view-model";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  badRequestResponse,
  errorResponse,
  successResponse,
} from "@/lib/route-utils";
import { navigationService } from "../service";

export const DESTINATION_ID_MAX_LENGTH = 128;

export type ParsedDestinationIds =
  | { ok: true; ids: string[] }
  | { ok: false; reason: string };

export const GET = withAnyAuth<NavigationViewModel>(
  async ({ clerkOrgId, clerkUserId, user }, request) => {
    const parsed = parseDestinationIds(
      new URL(request.url).searchParams.getAll("destinations")
    );
    if (!parsed.ok) {
      return badRequestResponse(parsed.reason);
    }

    try {
      const viewModel = await navigationService.buildNavigationViewModel({
        clerkOrgId: clerkOrgId ?? null,
        clerkUserId,
        destinationIds: parsed.ids,
        organizationId: user.organizationId ?? null,
      });

      return successResponse(viewModel);
    } catch (error) {
      return errorResponse("Failed to build navigation view model", error);
    }
  }
);

export function parseDestinationIds(
  raw: readonly string[]
): ParsedDestinationIds {
  const unique = new Set<string>();
  for (const candidate of raw) {
    const id = candidate.trim();
    if (id.length > DESTINATION_ID_MAX_LENGTH) {
      return {
        ok: false,
        reason: `each destinations id must be at most ${DESTINATION_ID_MAX_LENGTH} characters`,
      };
    }
    if (id.length > 0) {
      unique.add(id);
    }
  }
  if (unique.size > NAVIGATION_DESTINATION_LIMIT) {
    return {
      ok: false,
      reason: `destinations must name at most ${NAVIGATION_DESTINATION_LIMIT} ids`,
    };
  }
  return { ok: true, ids: Array.from(unique) };
}
