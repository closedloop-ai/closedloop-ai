import type { ConnectGitHubResponse } from "@repo/api/src/types/github";
import { GitHubConnectErrorCode } from "@repo/api/src/types/github-clerk-link";
import {
  GITHUB_ERROR_CODES,
  type GitHubErrorCode,
} from "@repo/api/src/types/github-status";
import { auth } from "@repo/auth/server";
import { log } from "@repo/observability/log";
import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { resolveApiOrigin } from "@/lib/api-origin";
import {
  GITHUB_OAUTH_RETURN_TO_COOKIE,
  GITHUB_OAUTH_RETURN_TO_COOKIE_PATH,
  GITHUB_OAUTH_STATE_COOKIE,
  getErrorRedirectUrl,
  getGitHubLinkRedirectUrl,
  getRequiresConfirmationRedirectUrl,
  getSuccessRedirectUrl,
  timingSafeCompare,
  verifyGitHubOAuthReturnToCookie,
} from "../github-utils";

type ConnectGitHubResponseBody = { data?: ConnectGitHubResponse };
type ConnectGitHubFailureBody = { code?: string };

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const cookieStore = await cookies();

    const makeErrorRedirect = (code: GitHubErrorCode): NextResponse => {
      const response = NextResponse.redirect(getErrorRedirectUrl(code));
      clearGithubOAuthCookies(response);
      return response;
    };

    const { userId, orgId, getToken } = await auth();

    if (!(userId && orgId)) {
      log.warn("[github/callback] Not authenticated");
      return makeErrorRedirect(GITHUB_ERROR_CODES.NOT_AUTHENTICATED);
    }

    const { searchParams } = new URL(request.url);

    const error = searchParams.get("error");
    if (error) {
      const errorDescription = searchParams.get("error_description");
      log.warn("[github/callback] OAuth error from GitHub", {
        error,
        errorDescription,
      });
      return makeErrorRedirect(GITHUB_ERROR_CODES.OAUTH_FAILED);
    }

    const state = searchParams.get("state");
    const installationId = searchParams.get("installation_id");

    log.info("[github/callback] Received callback params", {
      hasState: !!state,
      hasInstallationId: !!installationId,
      installationId,
    });

    if (!(installationId && state)) {
      log.warn("[github/callback] Missing required params", {
        hasState: !!state,
        hasInstallationId: !!installationId,
      });
      return makeErrorRedirect(GITHUB_ERROR_CODES.MISSING_PARAMS);
    }

    const storedState = cookieStore.get(GITHUB_OAUTH_STATE_COOKIE)?.value;

    if (!storedState) {
      log.warn("[github/callback] Missing stored state");
      return makeErrorRedirect(GITHUB_ERROR_CODES.INVALID_STATE);
    }

    if (!timingSafeCompare(storedState, state)) {
      log.warn("[github/callback] State mismatch");
      return makeErrorRedirect(GITHUB_ERROR_CODES.INVALID_STATE);
    }

    const returnTo =
      verifyGitHubOAuthReturnToCookie({
        cookieValue: cookieStore.get(GITHUB_OAUTH_RETURN_TO_COOKIE)?.value,
        now: Date.now(),
        state,
      }) ?? undefined;

    const clerkToken = await getToken();
    const apiResponse = await fetch(
      `${resolveApiOrigin(request)}/integrations/github/connect`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${clerkToken}`,
        },
        body: JSON.stringify({ installationId }),
      }
    );

    if (!apiResponse.ok) {
      const errorBody = await apiResponse.text();
      log.error("[github/callback] Failed to connect GitHub", {
        status: apiResponse.status,
        error:
          apiResponse.status >= 500
            ? "Internal server error"
            : errorBody.slice(0, 200),
      });
      const failureCode = readConnectFailureCode(errorBody);
      const redirectUrl =
        failureCode === GitHubConnectErrorCode.LinkRequired
          ? getGitHubLinkRedirectUrl(installationId, returnTo)
          : getErrorRedirectUrl(GITHUB_ERROR_CODES.CONNECTION_FAILED, returnTo);
      const errorResponse = NextResponse.redirect(redirectUrl);
      clearGithubOAuthCookies(errorResponse);
      return errorResponse;
    }

    const body = (await apiResponse.json()) as ConnectGitHubResponseBody;
    if (body.data && "status" in body.data) {
      log.info("[github/callback] Different-account reconnect detected", {
        userId,
        orgId,
        priorAccountId: body.data.priorAccount.accountId,
        newAccountId: body.data.newAccount.accountId,
      });
      const response = NextResponse.redirect(
        getRequiresConfirmationRedirectUrl({
          priorAccountId: body.data.priorAccount.accountId,
          priorAccountLogin: body.data.priorAccount.accountLogin,
          newAccountId: body.data.newAccount.accountId,
          newAccountLogin: body.data.newAccount.accountLogin,
          newInstallationId: body.data.newInstallationId,
        })
      );
      clearGithubOAuthCookies(response);
      return response;
    }

    log.info("[github/callback] GitHub connected successfully", {
      userId,
      orgId,
    });

    const response = NextResponse.redirect(getSuccessRedirectUrl(returnTo));
    clearGithubOAuthCookies(response);
    return response;
  } catch (error) {
    log.error("[github/callback] Failed to complete OAuth", { error });
    const response = NextResponse.redirect(
      getErrorRedirectUrl(GITHUB_ERROR_CODES.OAUTH_FAILED)
    );
    clearGithubOAuthCookies(response);
    return response;
  }
}

function readConnectFailureCode(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as ConnectGitHubFailureBody;
    return typeof parsed.code === "string" ? parsed.code : null;
  } catch {
    return null;
  }
}

function clearGithubOAuthCookies(response: NextResponse): void {
  response.cookies.set(GITHUB_OAUTH_STATE_COOKIE, "", { maxAge: 0, path: "/" });
  response.cookies.set(GITHUB_OAUTH_RETURN_TO_COOKIE, "", {
    maxAge: 0,
    path: GITHUB_OAUTH_RETURN_TO_COOKIE_PATH,
  });
}
