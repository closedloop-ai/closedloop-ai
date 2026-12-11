import "server-only";

import {
  BROWSER_SESSION_OFFSET_MAX,
  BROWSER_SESSION_PAGE_LIMIT_DEFAULT,
  BROWSER_SESSION_PAGE_LIMIT_MAX,
  type BrowserSessionListResponse,
} from "@repo/api/src/types/browser-session";
import { clampPageLimit } from "@repo/api/src/types/page-limit-bounds";
import { Result, Status } from "@repo/api/src/types/result";
import { clerkService } from "@/lib/auth/clerk-service";
import { clampPageOffset } from "@/lib/validators/pagination";

export type BrowserSessionRevokeError =
  | typeof Status.Conflict
  | typeof Status.NotFound;

export const browserSessionService = {
  async list(params: {
    clerkUserId: string;
    clerkSessionId: string | undefined;
    limit: number | undefined;
    offset: number | undefined;
    userAgent?: string;
  }): Promise<BrowserSessionListResponse> {
    const limit = clampPageLimit(params.limit, {
      defaultLimit: BROWSER_SESSION_PAGE_LIMIT_DEFAULT,
      maxLimit: BROWSER_SESSION_PAGE_LIMIT_MAX,
    });
    const offset = clampPageOffset(params.offset, BROWSER_SESSION_OFFSET_MAX);

    const page = await clerkService.listUserBrowserSessions({
      userId: params.clerkUserId,
      limit,
      offset,
      userAgent: params.userAgent,
    });

    return {
      sessions: page.sessions.map((session) => ({
        ...session,
        isCurrentSession:
          params.clerkSessionId !== undefined &&
          session.id === params.clerkSessionId,
      })),
      totalCount: page.totalCount,
      limit,
      offset,
      currentSessionKnown: params.clerkSessionId !== undefined,
    };
  },

  async revoke(params: {
    clerkUserId: string;
    clerkSessionId: string | undefined;
    sessionId: string;
  }): Promise<Result<true, BrowserSessionRevokeError>> {
    if (
      params.clerkSessionId !== undefined &&
      params.sessionId === params.clerkSessionId
    ) {
      return Result.err(Status.Conflict);
    }

    const owner = await clerkService.getBrowserSessionOwner(params.sessionId);

    if (owner === null || owner.userId !== params.clerkUserId) {
      return Result.err(Status.NotFound);
    }

    await clerkService.revokeBrowserSession(params.sessionId);
    return Result.ok(true);
  },
};
