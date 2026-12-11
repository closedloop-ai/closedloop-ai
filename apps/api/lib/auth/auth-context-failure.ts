import {
  AuthErrorCode,
  ORG_UNVERIFIABLE_MESSAGE,
} from "@repo/api/src/types/auth-error";
import { serviceUnavailableResponse } from "../route-utils";

export type ResolvedAuthContext = {
  organizationId: string;
  userId: string;
};

export const AuthContextFailure = {
  Unauthenticated: "unauthenticated",
  OrgUnverifiable: "org-unverifiable",
} as const;
export type AuthContextFailure =
  (typeof AuthContextFailure)[keyof typeof AuthContextFailure];

export type AnyAuthContextResult =
  | { ok: true; context: ResolvedAuthContext }
  | { ok: false; failure: AuthContextFailure };

export const UNAUTHENTICATED: AnyAuthContextResult = {
  ok: false,
  failure: AuthContextFailure.Unauthenticated,
};

export const ORG_UNVERIFIABLE: AnyAuthContextResult = {
  ok: false,
  failure: AuthContextFailure.OrgUnverifiable,
};

export function authContextFailureResponse(
  failure: AuthContextFailure
): Response {
  return AUTH_CONTEXT_FAILURE_RESPONSES[failure]();
}

const AUTH_CONTEXT_FAILURE_RESPONSES: Record<
  AuthContextFailure,
  () => Response
> = {
  [AuthContextFailure.Unauthenticated]: () =>
    new Response("Unauthorized", { status: 401 }),
  [AuthContextFailure.OrgUnverifiable]: () =>
    serviceUnavailableResponse(ORG_UNVERIFIABLE_MESSAGE, {
      code: AuthErrorCode.OrgUnverifiable,
    }),
};
