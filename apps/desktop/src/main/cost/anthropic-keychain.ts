import { execFileSync, type StdioOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { userInfo } from "node:os";
import { execFileNonBlocking } from "../../server/non-blocking-exec.js";

const KEYCHAIN_PROBE_TIMEOUT_MS = 800;

const KEYCHAIN_PROBE_DEADLINE_GRACE_MS = 200;

const KEYCHAIN_PROBE_TTL_PRESENT_MS = 10 * 60_000;

const KEYCHAIN_PROBE_TTL_ABSENT_MS = 60_000;

const KEYCHAIN_CACHE_MAX_ENTRIES = 8;

const SECURITY_BINARY_PATH = "/usr/bin/security";

const KEYCHAIN_ACCOUNT_PATTERN = /^[a-zA-Z0-9._-]+$/;

const KEYCHAIN_ACCOUNT_FALLBACK = "claude-code-user";

export type KeychainProbeDeps = {
  platform: string;
  account: string;
  itemExists: (service: string, account: string) => boolean;
};

export type KeychainProbeNonBlockingDeps = Omit<
  KeychainProbeDeps,
  "itemExists"
> & {
  itemExists: (service: string, account: string) => Promise<boolean>;
};

type KeychainCacheEntry = { value: boolean; expiresAt: number };

const keychainCache = new Map<string, KeychainCacheEntry>();

const keychainProbesInFlight = new Map<string, Promise<boolean>>();

export function keychainAccountName(
  env: Record<string, string | undefined>,
  osUserName: string | null
): string {
  const candidate = env.USER || osUserName || "";
  return KEYCHAIN_ACCOUNT_PATTERN.test(candidate)
    ? candidate
    : KEYCHAIN_ACCOUNT_FALLBACK;
}

export function probeKeychainCredential(
  service: string,
  deps: KeychainProbeDeps
): boolean {
  if (deps.platform !== "darwin") {
    return false;
  }
  try {
    return deps.itemExists(service, deps.account);
  } catch {
    return false;
  }
}

export async function probeKeychainCredentialNonBlocking(
  service: string,
  deps: KeychainProbeNonBlockingDeps
): Promise<boolean> {
  if (deps.platform !== "darwin") {
    return false;
  }
  try {
    return await deps.itemExists(service, deps.account);
  } catch {
    return false;
  }
}

function securityLookupArgs(service: string, account: string): string[] {
  return ["find-generic-password", "-a", account, "-s", service];
}

const SECURITY_LOOKUP_OPTIONS: { stdio: StdioOptions; timeout: number } = {
  stdio: ["ignore", "ignore", "ignore"],
  timeout: KEYCHAIN_PROBE_TIMEOUT_MS,
};

function securityItemExists(service: string, account: string): boolean {
  try {
    execFileSync(
      SECURITY_BINARY_PATH,
      securityLookupArgs(service, account),
      SECURITY_LOOKUP_OPTIONS
    );
    return true;
  } catch {
    return false;
  }
}

async function securityItemExistsNonBlocking(
  service: string,
  account: string
): Promise<boolean> {
  try {
    await execFileNonBlocking(
      SECURITY_BINARY_PATH,
      securityLookupArgs(service, account),
      SECURITY_LOOKUP_OPTIONS
    );
    return true;
  } catch (error) {
    return exitedZero(error);
  }
}

function exitedZero(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 0 &&
    !("signal" in error && error.signal)
  );
}

function realProbeIdentity(): Pick<KeychainProbeDeps, "platform" | "account"> {
  let osUserName: string | null = null;
  try {
    osUserName = userInfo().username;
  } catch {
    osUserName = null;
  }
  return {
    platform: process.platform,
    account: keychainAccountName(process.env, osUserName),
  };
}

function realProbeDeps(): KeychainProbeDeps {
  return { ...realProbeIdentity(), itemExists: securityItemExists };
}

function realProbeNonBlockingDeps(): KeychainProbeNonBlockingDeps {
  return { ...realProbeIdentity(), itemExists: securityItemExistsNonBlocking };
}

function rememberKeychainAnswer(
  service: string,
  value: boolean,
  now: number
): void {
  if (keychainCache.size >= KEYCHAIN_CACHE_MAX_ENTRIES) {
    keychainCache.clear();
  }
  const ttl = value
    ? KEYCHAIN_PROBE_TTL_PRESENT_MS
    : KEYCHAIN_PROBE_TTL_ABSENT_MS;
  keychainCache.set(service, { value, expiresAt: now + ttl });
}

function freshKeychainAnswer(
  service: string,
  now: number
): boolean | undefined {
  const cached = keychainCache.get(service);
  return cached && cached.expiresAt > now ? cached.value : undefined;
}

export function hasKeychainCredentialCached(
  service: string,
  now: number = Date.now(),
  deps?: KeychainProbeDeps
): boolean {
  const cached = freshKeychainAnswer(service, now);
  if (cached !== undefined) {
    return cached;
  }
  const value = probeKeychainCredential(service, deps ?? realProbeDeps());
  rememberKeychainAnswer(service, value, now);
  return value;
}

export function hasKeychainCredentialNonBlocking(
  service: string,
  now: number = Date.now(),
  deps?: KeychainProbeNonBlockingDeps
): boolean | Promise<boolean> {
  const cached = freshKeychainAnswer(service, now);
  if (cached !== undefined) {
    return cached;
  }
  const inFlight = keychainProbesInFlight.get(service);
  if (inFlight) {
    return inFlight;
  }
  const probeDeps = deps ?? realProbeNonBlockingDeps();
  if (probeDeps.platform !== "darwin") {
    rememberKeychainAnswer(service, false, now);
    return false;
  }
  const probe = settleByDeadline(
    probeKeychainCredentialNonBlocking(service, probeDeps),
    KEYCHAIN_PROBE_TIMEOUT_MS + KEYCHAIN_PROBE_DEADLINE_GRACE_MS
  ).then((value) => {
    if (keychainProbesInFlight.get(service) === probe) {
      keychainProbesInFlight.delete(service);
      rememberKeychainAnswer(service, value, now);
    }
    return value;
  });
  keychainProbesInFlight.set(service, probe);
  return probe;
}

function settleByDeadline(
  probe: Promise<boolean>,
  deadlineMs: number
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let immediate: ReturnType<typeof setImmediate> | undefined;
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      immediate = setImmediate(() => resolve(false));
      immediate.unref?.();
    }, deadlineMs);
    timer.unref?.();
  });
  return Promise.race([probe, deadline]).finally(() => {
    clearTimeout(timer);
    clearImmediate(immediate);
  });
}

export function resetKeychainCredentialCache(): void {
  keychainCache.clear();
  keychainProbesInFlight.clear();
}

export const ANTHROPIC_KEYCHAIN_SERVICE = "Claude Code-credentials";

const KEYCHAIN_PROFILE_HASH_LENGTH = 8;

export function anthropicKeychainService(configDir: string | null): string {
  if (configDir === null) {
    return ANTHROPIC_KEYCHAIN_SERVICE;
  }
  const digest = createHash("sha256")
    .update(configDir)
    .digest("hex")
    .slice(0, KEYCHAIN_PROFILE_HASH_LENGTH);
  return `${ANTHROPIC_KEYCHAIN_SERVICE}-${digest}`;
}
