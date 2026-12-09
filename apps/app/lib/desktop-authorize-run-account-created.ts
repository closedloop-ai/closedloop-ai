import { DESKTOP_AUTHORIZE_RUN_COOKIE } from "@repo/api/src/types/desktop-authorize-url";
import { parseDesktopAuthorizeParams } from "@repo/app/onboarding/lib/desktop-authorize-params";
import { auth, currentUser } from "@repo/auth/server";
import { log } from "@repo/observability/log";
import { cookies } from "next/headers";
import { parseDesktopAuthorizeRunCookie } from "./desktop-authorize-run";
import { desktopRunCreatedAccount } from "./desktop-run-created-account";
import { scheduleDesktopSignInAnalyticsReport } from "./desktop-sign-in-analytics";

export async function resolveDesktopRunAccountCreated({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}): Promise<boolean> {
  const cookieStore = await cookies();
  const run = parseDesktopAuthorizeRunCookie(
    cookieStore.get(DESKTOP_AUTHORIZE_RUN_COOKIE)?.value,
    Date.now()
  );
  if (run === null) {
    return false;
  }
  const parsed = parseDesktopAuthorizeParams(searchParams);
  if (!parsed.ok || parsed.params.state !== run.state) {
    return false;
  }

  try {
    const user = await currentUser();
    const created = desktopRunCreatedAccount(run, user);
    if (created) {
      scheduleDesktopSignInAnalyticsReport(run, auth);
    }
    return created;
  } catch (error) {
    log.warn("[desktop-authorize-run] Could not load the signed-in user", {
      status: "warn",
      error,
    });
    return false;
  }
}
