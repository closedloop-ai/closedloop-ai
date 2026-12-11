import { PersistedPersonInfoKey } from "./posthog-persistence-repair";

export const POSTHOG_SESSION_KEY = "$sesid";

const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const CONSENT_KEY_PREFIX = "__ph_opt_in_out_";

const PLUS_PATTERN = /\+/g;
const SLASH_PATTERN = /\//g;
const EQUALS_PATTERN = /=/g;

const OPTED_OUT_VALUES: ReadonlySet<string> = new Set(["0", "false", "no"]);

export type StoredSession = readonly [
  lastActivityTimestamp: number,
  sessionId: string,
  sessionStartTimestamp: number,
];

export const SharedSessionResumeOutcome = {
  OptedOut: "opted_out",
  NoCookieSession: "no_cookie_session",
  AlreadyCurrent: "already_current",
  UnreadableLocalRecord: "unreadable_local_record",
  LocalSessionNotComparable: "local_session_not_comparable",
  Resumed: "resumed",
} as const;
export type SharedSessionResumeOutcome =
  (typeof SharedSessionResumeOutcome)[keyof typeof SharedSessionResumeOutcome];

export type SharedSessionStorage = Pick<Storage, "getItem" | "setItem">;

export function postHogPersistenceName(token: string): string {
  const sanitized = token
    .replace(PLUS_PATTERN, "PL")
    .replace(SLASH_PATTERN, "SL")
    .replace(EQUALS_PATTERN, "EQ");
  return `ph_${sanitized}_posthog`;
}

export function resumeSharedSession({
  token,
  cookieHeader,
  storage,
  now = Date.now(),
}: {
  token: string;
  cookieHeader: string;
  storage: SharedSessionStorage;
  now?: number;
}): SharedSessionResumeOutcome {
  const name = postHogPersistenceName(token);
  if (isOptedOut(token, cookieHeader, storage)) {
    return SharedSessionResumeOutcome.OptedOut;
  }
  const cookieValues = readCookieValues(cookieHeader, name);
  const cookieSessions = cookieValues.map((value) =>
    value === null ? undefined : sessionOf(parseJson(value))
  );
  const latest = latestSession(cookieSessions);
  if (!latest) {
    return SharedSessionResumeOutcome.NoCookieSession;
  }
  const rawLocal = storage.getItem(name);
  const localRecord = rawLocal === null ? {} : parseJson(rawLocal);
  if (!isRecord(localRecord)) {
    return SharedSessionResumeOutcome.UnreadableLocalRecord;
  }
  if (POSTHOG_SESSION_KEY in localRecord) {
    const local = sessionOf(localRecord);
    if (!local) {
      return resumeOverClearedSession(
        storage,
        name,
        localRecord,
        cookieSessions,
        now
      );
    }
    if (!isMoreRecent(latest, local)) {
      return SharedSessionResumeOutcome.AlreadyCurrent;
    }
  } else {
    const loaded = cookieSessions[0];
    if (loaded && !isMoreRecent(latest, loaded)) {
      return SharedSessionResumeOutcome.AlreadyCurrent;
    }
  }
  storage.setItem(name, JSON.stringify(withSession(localRecord, latest)));
  return SharedSessionResumeOutcome.Resumed;
}

function resumeOverClearedSession(
  storage: SharedSessionStorage,
  name: string,
  localRecord: Record<string, unknown>,
  cookieSessions: readonly (StoredSession | undefined)[],
  now: number
): SharedSessionResumeOutcome {
  if (!isClearedSession(localRecord[POSTHOG_SESSION_KEY])) {
    return SharedSessionResumeOutcome.LocalSessionNotComparable;
  }
  const active = latestSession(
    cookieSessions.filter(
      (session) => session && now - session[0] <= SESSION_IDLE_TIMEOUT_MS
    )
  );
  if (!active) {
    return SharedSessionResumeOutcome.LocalSessionNotComparable;
  }
  storage.setItem(name, JSON.stringify(withSession(localRecord, active)));
  return SharedSessionResumeOutcome.Resumed;
}

function isClearedSession(stored: unknown): boolean {
  return (
    Array.isArray(stored) &&
    stored.length > 0 &&
    stored.every((part) => part === null)
  );
}

function withSession(
  record: Record<string, unknown>,
  session: StoredSession
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...record,
    [POSTHOG_SESSION_KEY]: [...session],
  };
  const sessionProps = next[PersistedPersonInfoKey.ClientSessionProps];
  if (isRecord(sessionProps) && sessionProps.sessionId !== session[1]) {
    delete next[PersistedPersonInfoKey.ClientSessionProps];
  }
  return next;
}

function isMoreRecent(candidate: StoredSession, current: StoredSession) {
  return candidate[0] > current[0];
}

function latestSession(
  sessions: readonly (StoredSession | undefined)[]
): StoredSession | undefined {
  let latest: StoredSession | undefined;
  for (const session of sessions) {
    if (session && (!latest || isMoreRecent(session, latest))) {
      latest = session;
    }
  }
  return latest;
}

function sessionOf(record: unknown): StoredSession | undefined {
  if (!isRecord(record)) {
    return undefined;
  }
  const stored = record[POSTHOG_SESSION_KEY];
  if (!Array.isArray(stored) || stored.length < 2) {
    return undefined;
  }
  const [lastActivity, sessionId, start = lastActivity] = stored;
  if (
    !isTimestamp(lastActivity) ||
    typeof sessionId !== "string" ||
    sessionId === "" ||
    !isTimestamp(start)
  ) {
    return undefined;
  }
  return [lastActivity, sessionId, start];
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isOptedOut(
  token: string,
  cookieHeader: string,
  storage: SharedSessionStorage
): boolean {
  const consentKey = `${CONSENT_KEY_PREFIX}${token}`;
  const stored =
    readCookieValues(cookieHeader, consentKey)[0] ??
    storage.getItem(consentKey);
  return (
    stored !== null && stored !== undefined && OPTED_OUT_VALUES.has(stored)
  );
}

function readCookieValues(
  cookieHeader: string,
  name: string
): (string | null)[] {
  const prefix = `${name}=`;
  const values: (string | null)[] = [];
  for (const pair of cookieHeader.split(";")) {
    const trimmed = pair.replace(LEADING_SPACES, "");
    if (trimmed.startsWith(prefix)) {
      values.push(decodeOrNull(trimmed.slice(prefix.length)));
    }
  }
  return values;
}

const LEADING_SPACES = /^ +/;

function decodeOrNull(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
