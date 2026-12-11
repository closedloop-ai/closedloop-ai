/**
 * ISS-14953: the one flag over the blocking onboarding sync changes (operator
 * decision, Saffi Hingorani). `apps/api` holds the Web download step until a
 * session has synced and walks an invitee into an empty organization through the
 * guided run; the shared dialog host, on web and Desktop, shows the "Failed
 * sync" state when its snapshot read fails with nothing cached (ISS-14790).
 * Declared on the server registry with `defineRestrictionFlag` and listed in
 * `RESTRICTION_FEATURE_FLAG_KEYS`, so no override path may touch it.
 */
export const ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY =
  "onboarding-sync-improvements" as const;
