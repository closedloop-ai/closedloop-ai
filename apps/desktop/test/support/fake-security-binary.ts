import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const FAKE_SECURITY_SUITE_TIMEOUT_MS = 10_000;

const tempDirs: string[] = [];

function makeFakeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

export const SECURITY_BINARY = "/usr/bin/security";

export const FakeSecurityMode = {
  Present: "present",
  Absent: "absent",
  Hang: "hang",
  Handshake: "handshake",
} as const;
export type FakeSecurityMode =
  (typeof FakeSecurityMode)[keyof typeof FakeSecurityMode];

type ChildProcessModule = typeof import("node:child_process");

let fakeSecurityPath: string | null = null;
let absentStubPath: string | null = null;

function absentStub(): string {
  if (absentStubPath === null) {
    const dir = makeFakeDir("keychain-absent-stub-");
    absentStubPath = join(dir, "security");
    writeFileSync(absentStubPath, "#!/bin/sh\nexit 44\n");
    chmodSync(absentStubPath, 0o755);
  }
  return absentStubPath;
}

function redirect(file: unknown): unknown {
  return file === SECURITY_BINARY ? (fakeSecurityPath ?? absentStub()) : file;
}

export function redirectSecurityBinary(
  original: ChildProcessModule
): ChildProcessModule {
  const wrap = <F extends (...args: never[]) => unknown>(fn: F): F =>
    ((file: unknown, ...rest: unknown[]) =>
      (fn as unknown as (...args: unknown[]) => unknown)(
        redirect(file),
        ...rest
      )) as unknown as F;
  return {
    ...original,
    execFileSync: wrap(original.execFileSync),
    execFile: wrap(original.execFile),
    spawn: wrap(original.spawn),
  };
}

export type FakeSecurity = {
  started: () => boolean;
  acked: () => boolean;
  args: () => string[];
  release: () => void;
  answered: () => boolean;
};

export function installFakeSecurity(mode: FakeSecurityMode): FakeSecurity {
  const dir = makeFakeDir("keychain-fake-security-");
  const path = join(dir, "security");
  const started = join(dir, "started");
  const ack = join(dir, "ack");
  const argsFile = join(dir, "args");
  const releaseFile = join(dir, "release");
  const answered = join(dir, "answered");
  const body: Record<FakeSecurityMode, string> = {
    present: `: > '${answered}'\nexit 0`,
    absent: "exit 44",
    hang: "exec sleep 5",
    handshake: [
      "i=0",
      "while [ $i -lt 10 ]; do",
      `  if [ -f '${releaseFile}' ]; then : > '${ack}'; exit 0; fi`,
      "  sleep 0.02",
      "  i=$((i + 1))",
      "done",
      "exit 0",
    ].join("\n"),
  };
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `: > '${started}'`,
      `for arg in "$@"; do printf '%s\\n' "$arg" >> '${argsFile}'; done`,
      body[mode],
      "",
    ].join("\n")
  );
  chmodSync(path, 0o755);
  fakeSecurityPath = path;
  return {
    started: () => existsSync(started),
    acked: () => existsSync(ack),
    args: () =>
      existsSync(argsFile)
        ? readFileSync(argsFile, "utf8").split("\n").filter(Boolean)
        : [],
    release: () => writeFileSync(releaseFile, ""),
    answered: () => existsSync(answered),
  };
}

export function resetFakeSecurity(): void {
  fakeSecurityPath = null;
  absentStubPath = null;
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}
