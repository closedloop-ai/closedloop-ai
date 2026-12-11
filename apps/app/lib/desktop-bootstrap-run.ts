import { DESKTOP_AUTHORIZE_RUN_COOKIE } from "@repo/api/src/types/desktop-authorize-url";
import type { DesktopBootstrapMintRequest } from "@repo/api/src/types/desktop-bootstrap";
import { parseDesktopAuthorizeParams } from "@repo/app/onboarding/lib/desktop-authorize-params";
import { cookies } from "next/headers";
import {
  type DesktopAuthorizeRun,
  parseDesktopAuthorizeRunCookie,
} from "./desktop-authorize-run";

export type DesktopBootstrapBrowserRun = Omit<
  DesktopBootstrapMintRequest,
  "webAppOrigin"
> &
  Pick<DesktopAuthorizeRun, "issuedAt" | "userId"> & {
    bootstrapSupported: boolean;
    state: string;
  };

export async function resolveDesktopBootstrapBrowserRun(): Promise<DesktopBootstrapBrowserRun | null> {
  const cookieStore = await cookies();
  return desktopBootstrapBrowserRunFromCookie(
    cookieStore.get(DESKTOP_AUTHORIZE_RUN_COOKIE)?.value,
    Date.now()
  );
}

export function desktopBootstrapBrowserRunFromCookie(
  cookieValue: string | undefined,
  now: number
): DesktopBootstrapBrowserRun | null {
  const run = parseDesktopAuthorizeRunCookie(cookieValue, now);
  if (run === null || run.consumed === true) {
    return null;
  }
  const parsed = parseDesktopAuthorizeParams(
    searchParamsToRecord(new URLSearchParams(run.query))
  );
  if (!parsed.ok) {
    return null;
  }
  const { params } = parsed;
  return {
    issuedAt: run.issuedAt,
    ...(run.userId ? { userId: run.userId } : {}),
    bootstrapSupported: params.bootstrapSupported,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: params.codeChallengeMethod,
    gatewayId: params.gatewayId,
    gatewayPublicKeyPem: params.gatewayPublicKeyPem,
    redirectUri: params.redirectUri,
    state: params.state,
  };
}

function searchParamsToRecord(
  searchParams: URLSearchParams
): Record<string, string | string[] | undefined> {
  const record: Record<string, string | string[] | undefined> =
    Object.create(null);
  for (const key of new Set(searchParams.keys())) {
    const values = searchParams.getAll(key);
    record[key] = values.length === 1 ? values[0] : values;
  }
  return record;
}
