export const AuthErrorCode = {
  OrgForbidden: "org_forbidden",
  OrgUnverifiable: "org_unverifiable",
} as const;

export type AuthErrorCode = (typeof AuthErrorCode)[keyof typeof AuthErrorCode];

export const ORG_UNVERIFIABLE_MESSAGE =
  "Couldn't verify your organization. Try again.";

const SESSION_AUTH_ERROR_CODES: Record<AuthErrorCode, boolean> = {
  [AuthErrorCode.OrgForbidden]: true,
  [AuthErrorCode.OrgUnverifiable]: false,
};

const SESSION_AUTH_ERROR_CODE_SET: ReadonlySet<string> = new Set(
  Object.entries(SESSION_AUTH_ERROR_CODES)
    .filter(([, isSessionFailure]) => isSessionFailure)
    .map(([code]) => code)
);

export function isSessionAuthErrorCode(code: string | undefined): boolean {
  return code !== undefined && SESSION_AUTH_ERROR_CODE_SET.has(code);
}

const AUTH_ERROR_CODE_SET: ReadonlySet<string> = new Set(
  Object.keys(SESSION_AUTH_ERROR_CODES)
);

export function isAuthErrorCode(
  code: string | undefined
): code is AuthErrorCode {
  return code !== undefined && AUTH_ERROR_CODE_SET.has(code);
}
