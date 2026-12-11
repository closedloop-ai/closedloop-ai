"use client";

import {
  resumeSharedSession,
  type SharedSessionStorage,
} from "./posthog-shared-session";

export function PostHogSharedSessionGuard({ token }: { token: string }) {
  if (!resumedThisDocument && globalThis.document !== undefined) {
    resumedThisDocument = true;
    const cookieHeader = readDocumentCookie();
    if (cookieHeader !== null) {
      resumeSharedSession({
        token,
        cookieHeader,
        storage: blockableLocalStorage,
      });
    }
  }
  return null;
}

let resumedThisDocument = false;

function readDocumentCookie(): string | null {
  try {
    return globalThis.document.cookie;
  } catch {
    return null;
  }
}

const blockableLocalStorage: SharedSessionStorage = {
  getItem(key) {
    try {
      return globalThis.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      globalThis.localStorage.setItem(key, value);
    } catch {}
  },
};
