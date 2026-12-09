"use client";

import { AuthErrorCode, isAuthErrorCode } from "@repo/api/src/types/auth-error";
import { ApiError } from "../api/api-error";

type AuthRejectionListener = () => void;

export const OWNS_AUTH_REJECTION_META_KEY = "ownsAuthRejection" as const;

export const AuthRejectionReason = {
  SessionExpired: "session-expired",
  OrgUnconfirmed: "org-unconfirmed",
  OrgUnverifiable: "org-unverifiable",
} as const;
export type AuthRejectionReason =
  (typeof AuthRejectionReason)[keyof typeof AuthRejectionReason];

let authRejection: AuthRejectionReason | null = null;
const listeners = new Set<AuthRejectionListener>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

export function getAuthRejected(): boolean {
  return authRejection !== null;
}

export function publishAuthRejectionIfAuthError(error: unknown): void {
  const reason = classifyAuthRejection(error);
  if (reason !== null && authRejection === null) {
    authRejection = reason;
    notify();
  }
}

export function clearAuthRejection(): void {
  if (authRejection === null) {
    return;
  }
  authRejection = null;
  notify();
}

export function subscribeAuthRejection(
  listener: AuthRejectionListener
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function queryOwnsAuthRejection(
  meta: Record<string, unknown> | undefined
): boolean {
  return meta?.[OWNS_AUTH_REJECTION_META_KEY] === true;
}

export function isSessionAuthRejection(error: unknown): boolean {
  return classifyAuthRejection(error) !== null;
}

export function getAuthRejectionReason(): AuthRejectionReason | null {
  return authRejection;
}

export function classifyAuthRejection(
  error: unknown
): AuthRejectionReason | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  const tagged = classifyServerTaggedRejection(error);
  if (tagged !== null) {
    return tagged;
  }
  if (error.isUnauthorized()) {
    return AuthRejectionReason.SessionExpired;
  }
  return null;
}

export function isServerTaggedSessionRejection(error: unknown): boolean {
  return (
    error instanceof ApiError && classifyServerTaggedRejection(error) !== null
  );
}

function classifyServerTaggedRejection(
  error: ApiError
): AuthRejectionReason | null {
  if (!isAuthErrorCode(error.code)) {
    return null;
  }
  return SERVER_TAGGED_REJECTION_REASONS[error.code];
}

const SERVER_TAGGED_REJECTION_REASONS: Record<
  AuthErrorCode,
  AuthRejectionReason
> = {
  [AuthErrorCode.OrgForbidden]: AuthRejectionReason.OrgUnconfirmed,
  [AuthErrorCode.OrgUnverifiable]: AuthRejectionReason.OrgUnverifiable,
};

export function publishAuthRejectionForQuery(
  error: unknown,
  meta: Record<string, unknown> | undefined
): void {
  if (queryOwnsAuthRejection(meta) && !isServerTaggedSessionRejection(error)) {
    return;
  }
  publishAuthRejectionIfAuthError(error);
}

export function isIdentityProbeAuthRejection(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.isUnauthorized() || error.isForbidden())
  );
}
