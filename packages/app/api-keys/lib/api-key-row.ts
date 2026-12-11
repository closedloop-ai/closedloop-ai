import type { ApiKey } from "@repo/api/src/types/api-key";
import { formatDate } from "../../shared/lib/date-utils";

export const ApiKeyStatus = {
  Active: "active",
  Expired: "expired",
  Revoked: "revoked",
} as const;

export type ApiKeyStatus = (typeof ApiKeyStatus)[keyof typeof ApiKeyStatus];

export const API_KEY_STATUS_LABEL: Record<ApiKeyStatus, string> = {
  [ApiKeyStatus.Active]: "Active",
  [ApiKeyStatus.Expired]: "Expired",
  [ApiKeyStatus.Revoked]: "Revoked",
};

export function describeApiKeyStatus(key: ApiKey, now: Date): ApiKeyStatus {
  if (key.revokedAt !== null) {
    return ApiKeyStatus.Revoked;
  }
  if (key.expiresAt !== null && new Date(key.expiresAt) <= now) {
    return ApiKeyStatus.Expired;
  }
  return ApiKeyStatus.Active;
}

export function isApiKeyActive(key: ApiKey, now: Date): boolean {
  return describeApiKeyStatus(key, now) === ApiKeyStatus.Active;
}

export function formatApiKeyDate(date: Date | null): string {
  return date === null ? "—" : formatDate(date);
}
