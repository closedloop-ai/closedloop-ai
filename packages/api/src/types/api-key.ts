export const ApiKeyScope = {
  Read: "read",
  Write: "write",
  Delete: "delete",
  Admin: "admin",
} as const;
export type ApiKeyScope = (typeof ApiKeyScope)[keyof typeof ApiKeyScope];

export const API_KEY_SCOPES = [
  ApiKeyScope.Read,
  ApiKeyScope.Write,
  ApiKeyScope.Delete,
  ApiKeyScope.Admin,
] as const satisfies readonly ApiKeyScope[];

type AssertNever<T extends never> = T;

type _EveryApiKeyScopeIsListed = AssertNever<
  Exclude<ApiKeyScope, (typeof API_KEY_SCOPES)[number]>
>;

export const DESKTOP_POP_GATEWAY_ID_HEADER = "X-Desktop-Gateway-Id";
export const DESKTOP_POP_TIMESTAMP_HEADER = "X-Desktop-Timestamp";
export const DESKTOP_POP_SIGNATURE_HEADER = "X-Desktop-Signature";
export const DESKTOP_POP_HEADER_NAMES = [
  DESKTOP_POP_GATEWAY_ID_HEADER,
  DESKTOP_POP_TIMESTAMP_HEADER,
  DESKTOP_POP_SIGNATURE_HEADER,
] as const;
export type DesktopPopHeaderName = (typeof DESKTOP_POP_HEADER_NAMES)[number];

export type ApiKey = {
  id: string;
  organizationId: string;
  userId: string;
  name: string;
  keyPrefix: string;
  expiresAt: Date | null;
  scopes: ApiKeyScope[];
  lastUsedAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
};

export type CreateApiKeyInput = {
  name: string;
  expiresAt?: Date;
};

export type CreateApiKeyResponse = ApiKey & {
  plaintext: string;
};

export type VerifiedApiKeyContext = {
  userId: string;
  organizationId: string;
  scopes: ApiKeyScope[];
};
