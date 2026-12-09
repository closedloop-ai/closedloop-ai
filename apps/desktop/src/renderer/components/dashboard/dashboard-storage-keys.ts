export const dashboardOnboardedStorageKey = "cl-desktop-dashboard-onboarded";

export const dashboardTourSeenStorageKey = "cl-desktop-dashboard-tour-seen";

/**
 * LocalStorage flag set once the post-auth invite spotlight has been ANSWERED
 * for one organization — by inviting or by "Maybe later" (ISS-5489, PLN-1694
 * M2). Until ISS-14699 the nudge was a pop-up and any close answered it; the
 * inline sidebar card has no other way to close.
 *
 * Keyed BY ORG, unlike the two flags above, because the nudge itself is
 * per-org: "invite your team" means a different team in each one, and an answer
 * given for the org you were in last month is not an answer for the one you
 * joined today. Device scope comes free — `localStorage` is this install's.
 *
 * Kept here with the other "what has this install already been shown" flags on
 * purpose: splitting those answers across files is how one of them gets missed.
 * It is renderer-local rather than a `settings-store` key for the same reason
 * the first-run flags are — no main-process consumer reads it, and a nudge that
 * silently re-appears after a profile wipe costs one dismissal, not correctness.
 */
export function inviteSpotlightDismissedStorageKey(
  organizationId: string
): string {
  return `cl-desktop-invite-spotlight-dismissed:${organizationId}`;
}

export const desktopGuestGuidedOnboardingStorageKey =
  "cl-desktop-guest-guided-onboarding";

export function readFlag(key: string): boolean {
  try {
    return getLocalStorage()?.getItem(key) === DASHBOARD_FLAG_SET;
  } catch {
    return false;
  }
}

export function writeFlag(key: string): void {
  try {
    getLocalStorage()?.setItem(key, DASHBOARD_FLAG_SET);
  } catch {}
}

function getLocalStorage(): Storage | null {
  try {
    const storage = globalThis.localStorage;
    if (
      !storage ||
      typeof storage.getItem !== "function" ||
      typeof storage.setItem !== "function"
    ) {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

export const DASHBOARD_FLAG_SET = "1";

export function readRawFlag(key: string): unknown {
  try {
    return getLocalStorage()?.getItem(key);
  } catch {
    return;
  }
}

export function writeRawFlag(key: string, value: string): void {
  try {
    getLocalStorage()?.setItem(key, value);
  } catch {}
}

export function removeRawFlag(key: string): void {
  try {
    getLocalStorage()?.removeItem(key);
  } catch {}
}
