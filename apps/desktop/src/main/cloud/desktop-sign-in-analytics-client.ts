import {
  DesktopSignInAnalyticsPath,
  type DesktopSignInAnalyticsRegistration,
} from "@repo/api/src/types/desktop-sign-in-analytics.ts";
import type { SessionFetchOptions } from "../util/api-response-utils.js";

export async function registerDesktopSignInAnalytics(
  options: Pick<SessionFetchOptions, "fetch" | "getApiOrigin">,
  registration: DesktopSignInAnalyticsRegistration
): Promise<void> {
  try {
    await (options.fetch ?? fetch)(
      new URL(DesktopSignInAnalyticsPath.Register, options.getApiOrigin()),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(registration),
        signal: AbortSignal.timeout(10_000),
      }
    );
  } catch {}
}
