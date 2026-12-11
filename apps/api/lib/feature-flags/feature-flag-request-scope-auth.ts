import {
  FEATURE_FLAG_OVERRIDES_HEADER,
  FEATURE_FLAGS_CHECKED_HEADER,
  parseFeatureFlagOverrides,
} from "@repo/api/src/types/feature-flag-overrides";
import { isStaffEmail } from "@repo/api/src/types/staff-email";
import { runWithFeatureFlagRequestScope } from "./feature-flag-request-scope";
import { evaluateServerFeatureFlagForDistinctId } from "./server-feature-flag-evaluation";
import { DEV_MODE_SERVER_FLAG } from "./server-feature-flags";

export type FeatureFlagRequestCaller = {
  clerkUserId: string | null | undefined;
  email: string | null | undefined;
};

export async function runWithFeatureFlagOverrides<T extends Response>(
  request: Request,
  caller: FeatureFlagRequestCaller,
  handler: () => Promise<T>
): Promise<T> {
  const header = request.headers.get(FEATURE_FLAG_OVERRIDES_HEADER);
  const distinctId = caller.clerkUserId;
  if (header === null || !distinctId) {
    return handler();
  }

  let verified: Promise<Readonly<Record<string, boolean>> | null> | null = null;
  const overrides = () => {
    verified ??= verifyOverrides(header, distinctId, caller.email);
    return verified;
  };
  const checkedKeys = new Set<string>();

  const response = await runWithFeatureFlagRequestScope(
    { distinctId, overrides, checkedKeys },
    handler
  );
  if ((await overrides()) !== null) {
    response.headers.set(
      FEATURE_FLAGS_CHECKED_HEADER,
      [...checkedKeys].join(",")
    );
  }
  return response;
}

async function verifyOverrides(
  header: string,
  distinctId: string,
  email: string | null | undefined
): Promise<Readonly<Record<string, boolean>> | null> {
  if (!isStaffEmail(email)) {
    return null;
  }
  const devModeEnabled = await evaluateServerFeatureFlagForDistinctId(
    DEV_MODE_SERVER_FLAG,
    distinctId
  );
  if (devModeEnabled !== true) {
    return null;
  }
  try {
    return parseFeatureFlagOverrides(JSON.parse(header));
  } catch {
    return parseFeatureFlagOverrides(null);
  }
}
