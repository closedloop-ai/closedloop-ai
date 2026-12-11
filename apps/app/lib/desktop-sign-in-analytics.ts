import { DESKTOP_AUTHORIZE_QUERY_PARAMS } from "@repo/api/src/types/desktop-authorize-url";
import { DesktopSignInAnalyticsPath } from "@repo/api/src/types/desktop-sign-in-analytics";
import { clerkClient } from "@repo/auth/server";
import { after } from "next/server";
import { resolveApiOrigin } from "./api-origin";
import type { DesktopAuthorizeRun } from "./desktop-authorize-run";
import { desktopRunCreatedAccount } from "./desktop-run-created-account";

type ReportSession = {
  userId: string | null;
  getToken: () => Promise<string | null>;
};

export function scheduleDesktopSignInAnalyticsReport(
  run: DesktopAuthorizeRun | null,
  resolveSession: () => Promise<ReportSession>
): void {
  if (!run || run.consumed) {
    return;
  }
  try {
    const sessionPromise = resolveSession()
      .then(async (session) => ({
        userId: session.userId,
        token: await session.getToken(),
      }))
      .catch(() => null);
    after(async () => {
      try {
        const session = await sessionPromise;
        if (!session?.userId || (run.userId && run.userId !== session.userId)) {
          return;
        }
        const client = await clerkClient();
        const user = await client.users.getUser(session.userId);
        if (!desktopRunCreatedAccount(run, user)) {
          return;
        }
        const codeChallenge = new URLSearchParams(run.query).get(
          DESKTOP_AUTHORIZE_QUERY_PARAMS.codeChallenge
        );
        const token = session.token;
        if (!(codeChallenge && token)) {
          return;
        }
        await fetch(
          new URL(DesktopSignInAnalyticsPath.Report, resolveApiOrigin()),
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ codeChallenge }),
            signal: AbortSignal.timeout(10_000),
          }
        );
      } catch {}
    });
  } catch {}
}
