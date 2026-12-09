import os from "node:os";
import path from "node:path";
import {
  DAEMON_HOME_ENV,
  DaemonHomeCandidateKind,
  type DaemonPathsInput,
  daemonHomeCandidate,
  desktopUserDataDirs,
} from "@repo/api/src/types/session-mesh-local";

export function resolveDaemonHome(
  input: DaemonPathsInput = currentDaemonPathsInput()
): string {
  const home = resolveCandidateDaemonHome(input);
  for (const desktopDir of desktopUserDataDirs(input)) {
    if (pathsOverlap(home, desktopDir, input.platform)) {
      throw new DaemonHomeConflictError(home, desktopDir);
    }
  }
  return home;
}

export class DaemonHomeConflictError extends Error {
  readonly daemonHome: string;
  readonly desktopUserData: string;

  constructor(daemonHome: string, desktopUserData: string) {
    super(
      `Daemon data dir ${daemonHome} overlaps Desktop userData ${desktopUserData}`
    );
    this.name = "DaemonHomeConflictError";
    this.daemonHome = daemonHome;
    this.desktopUserData = desktopUserData;
  }
}

export class DaemonHomeNotAbsoluteError extends Error {
  readonly value: string;

  constructor(value: string) {
    super(`${DAEMON_HOME_ENV} must be an absolute path, got "${value}"`);
    this.name = "DaemonHomeNotAbsoluteError";
    this.value = value;
  }
}

function currentDaemonPathsInput(): DaemonPathsInput {
  return {
    platform: process.platform,
    homeDir: os.homedir(),
    env: process.env,
  };
}

function resolveCandidateDaemonHome(input: DaemonPathsInput): string {
  const candidate = daemonHomeCandidate(input);
  if (candidate.kind === DaemonHomeCandidateKind.Relative) {
    throw new DaemonHomeNotAbsoluteError(candidate.override);
  }
  return candidate.home;
}

function pathsOverlap(
  a: string,
  b: string,
  platform: NodeJS.Platform
): boolean {
  const normalize = (value: string) => {
    const resolved = path.resolve(value);
    return platform === "darwin" ? resolved.toLowerCase() : resolved;
  };
  const left = normalize(a);
  const right = normalize(b);
  return isSameOrInside(left, right) || isSameOrInside(right, left);
}

function isSameOrInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    !(
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    )
  );
}
