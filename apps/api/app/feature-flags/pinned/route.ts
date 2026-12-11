import type { PinnedFeatureFlagsResponse } from "@repo/api/src/types/feature-flag-snapshot";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { readActiveFeatureFlagSnapshot } from "@/lib/feature-flags/feature-flag-snapshot";
import { successResponse } from "@/lib/route-utils";

export const GET = withAnyAuth<
  PinnedFeatureFlagsResponse,
  "/feature-flags/pinned"
>(async () => {
  const snapshot = await readActiveFeatureFlagSnapshot();
  return successResponse({
    snapshot: snapshot
      ? { takenAt: snapshot.takenAt, flags: snapshot.flags }
      : null,
  });
});
