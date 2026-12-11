import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { DesktopSessionStore } from "../main/session/desktop-session-store.js";

const SNAPSHOT_FILE_NAME = "sign-in-status.json";
const SNAPSHOT_FILE_MODE = 0o600;
const DATA_DIR_MODE = 0o700;

export const DaemonSignInState = {
  SignedIn: "signed_in",
  SignedOut: "signed_out",
  RefreshFailed: "refresh_failed",
  CredentialsUnreadable: "credentials_unreadable",
} as const;
export type DaemonSignInState =
  (typeof DaemonSignInState)[keyof typeof DaemonSignInState];

const SIGN_IN_STATES = [
  DaemonSignInState.SignedIn,
  DaemonSignInState.SignedOut,
  DaemonSignInState.RefreshFailed,
  DaemonSignInState.CredentialsUnreadable,
] as const;

const accountSchema = z.object({
  userId: z.string(),
  organizationId: z.string(),
  email: z.string().nullable(),
  organizationName: z.string().nullable(),
});

const snapshotSchema = z.object({
  state: z.enum(SIGN_IN_STATES),
  account: accountSchema.nullable(),
});

export type DaemonAccount = z.infer<typeof accountSchema>;

export type DaemonSignInSnapshot = z.infer<typeof snapshotSchema>;

export type DaemonSignInStatus = {
  state: DaemonSignInState;
  account: DaemonAccount | null;
};

export type ResolveDaemonSignInStatusInput = {
  dataDir: string;
  sessionStore: Pick<DesktopSessionStore, "getSession" | "hasSession">;
  now?: () => number;
};

export function resolveDaemonSignInStatus(
  input: ResolveDaemonSignInStatusInput
): DaemonSignInStatus {
  const now = input.now ?? Date.now;
  const snapshot = readDaemonSignInSnapshot(input.dataDir);
  const stored = input.sessionStore.getSession();
  if (stored) {
    if (Date.parse(stored.refreshTokenExpiresAt) <= now()) {
      return { state: DaemonSignInState.RefreshFailed, account: null };
    }
    const known = snapshot?.account;
    return {
      state: DaemonSignInState.SignedIn,
      account:
        known?.userId === stored.userId &&
        known.organizationId === stored.organizationId
          ? known
          : {
              userId: stored.userId,
              organizationId: stored.organizationId,
              email: null,
              organizationName: null,
            },
    };
  }
  if (input.sessionStore.hasSession()) {
    return { state: DaemonSignInState.CredentialsUnreadable, account: null };
  }
  return {
    state:
      snapshot?.state === DaemonSignInState.RefreshFailed
        ? DaemonSignInState.RefreshFailed
        : DaemonSignInState.SignedOut,
    account: null,
  };
}

export function readDaemonSignInSnapshot(
  dataDir: string
): DaemonSignInSnapshot | null {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(dataDir, SNAPSHOT_FILE_NAME), "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = snapshotSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeDaemonSignInSnapshot(
  dataDir: string,
  snapshot: DaemonSignInSnapshot
): void {
  fs.mkdirSync(dataDir, { recursive: true, mode: DATA_DIR_MODE });
  const target = path.join(dataDir, SNAPSHOT_FILE_NAME);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(snapshot), {
      mode: SNAPSHOT_FILE_MODE,
    });
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}
