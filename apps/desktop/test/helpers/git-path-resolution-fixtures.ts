import { chmodSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { STRICT_BINARY_OVERRIDES_ENV_VAR } from "../../src/server/operations/binary-path-overrides.js";
import {
  resetShellPathCache,
  resetShellPathCacheOnlyForTest,
  withShellPathEnvForTest,
} from "../../src/server/shell-path.js";

const EXECUTABLE = 0o755;
const NOT_EXECUTABLE = 0o644;

const OBSERVER_POLL_MS = 10;

const WAIT_TENTHS = 40;

export type RevocableBinary = {
  path: string;
  revoke: () => void;
};

export function revocableBinary(
  dir: string,
  name: string,
  script: string
): RevocableBinary {
  const binaryPath = path.join(dir, name);
  writeFileSync(binaryPath, script, { mode: EXECUTABLE });
  return {
    path: binaryPath,
    revoke: () => chmodSync(binaryPath, NOT_EXECUTABLE),
  };
}

export function assertStrictBinaryOverrides(): void {
  if (process.env[STRICT_BINARY_OVERRIDES_ENV_VAR] !== "1") {
    throw new Error(
      `${STRICT_BINARY_OVERRIDES_ENV_VAR}=1 is required (set by scripts/run-node-tests.mjs)`
    );
  }
}

export function strictRefusalPattern(overridePath: string): RegExp {
  return new RegExp(
    `Binary override for "git" is configured but not executable: ${escapeRegExp(overridePath)}`
  );
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const CacheScope = {
  Context: "context",
  Global: "global",
} as const;
export type CacheScope = (typeof CacheScope)[keyof typeof CacheScope];

export type ColdShellProbe = {
  shell: string;
  binDir: string;
  probeDir: string;
  env: NodeJS.ProcessEnv;
  announceLines: (name: string) => string[];
  resetNow: (name: string) => void;
  start: () => void;
  stop: () => void;
  state: () => Promise<ProbeState>;
};

export type ProbeState = {
  started: string[];
  unacked: string[];
  startedAfterReset: (name: string) => string[];
};

export async function coldShellProbe(options: {
  root: string;
  scope: CacheScope;
}): Promise<ColdShellProbe> {
  const binDir = path.join(options.root, "probe-bin");
  const probeDir = path.join(options.root, "probe-markers");
  await fs.mkdir(binDir, { recursive: true });
  await fs.mkdir(probeDir, { recursive: true });
  const shell = path.join(options.root, "fake-login-shell");
  await fs.writeFile(
    shell,
    [
      "#!/bin/sh",
      `d=${JSON.stringify(probeDir)}`,
      ': > "$d/started-$$"',
      "i=0",
      `while [ ! -f "$d/release-$$" ]; do i=$((i + 1)); if [ "$i" -gt ${WAIT_TENTHS} ]; then break; fi; sleep 0.1; done`,
      'if [ -f "$d/release-$$" ]; then : > "$d/ack-$$"; fi',
      `echo "__CLPATH_START__${binDir}:/usr/bin:/bin__CLPATH_END__"`,
      "",
    ].join("\n"),
    { mode: EXECUTABLE }
  );

  const order: string[] = [];
  const released = new Set<string>();
  const handledAnnouncements = new Set<string>();
  let timer: ReturnType<typeof setInterval> | null = null;

  const reset = (): void => {
    if (options.scope === CacheScope.Context) {
      resetShellPathCacheOnlyForTest();
    } else {
      resetShellPathCache();
    }
  };

  const recordReset = (name: string): void => {
    reset();
    order.push(`reset:${name}`);
  };

  const poll = async (): Promise<void> => {
    const names = await fs.readdir(probeDir);
    for (const name of names) {
      if (name.startsWith("started-")) {
        const id = name.slice("started-".length);
        if (!released.has(id)) {
          released.add(id);
          order.push(`probe:${id}`);
          await fs.writeFile(path.join(probeDir, `release-${id}`), "");
        }
      } else if (name.startsWith("announce-")) {
        const announced = name.slice("announce-".length);
        if (!handledAnnouncements.has(announced)) {
          handledAnnouncements.add(announced);
          recordReset(announced);
          await fs.writeFile(
            path.join(probeDir, `reset-done-${announced}`),
            ""
          );
        }
      }
    }
  };

  return {
    shell,
    binDir,
    probeDir,
    env: {
      ...process.env,
      SHELL: shell,
      PATH: `${binDir}:/usr/bin:/bin`,
    },
    announceLines: (name) => [
      `: > ${JSON.stringify(path.join(probeDir, `announce-${name}`))}`,
      "i=0",
      `while [ ! -f ${JSON.stringify(path.join(probeDir, `reset-done-${name}`))} ]; do i=$((i + 1)); if [ "$i" -gt ${WAIT_TENTHS} ]; then break; fi; sleep 0.1; done`,
    ],
    resetNow: recordReset,
    start: () => {
      timer = setInterval(() => {
        poll().catch(() => {});
      }, OBSERVER_POLL_MS);
    },
    stop: () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
    state: async () => {
      await poll();
      const names = new Set(await fs.readdir(probeDir));
      const started = order
        .filter((entry) => entry.startsWith("probe:"))
        .map((entry) => entry.slice("probe:".length));
      return {
        started,
        unacked: started.filter((id) => !names.has(`ack-${id}`)),
        startedAfterReset: (name) => {
          const index = order.indexOf(`reset:${name}`);
          if (index === -1) {
            return [];
          }
          return order
            .slice(index + 1)
            .filter((entry) => entry.startsWith("probe:"))
            .map((entry) => entry.slice("probe:".length));
        },
      };
    },
  };
}

export function snapshotEnv(keys: readonly string[]): () => void {
  const saved = new Map<string, string | undefined>(
    keys.map((key) => [key, process.env[key]])
  );
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  };
}

export async function withColdShell<T>(
  probe: ColdShellProbe,
  fn: () => Promise<T>
): Promise<T> {
  return await withShellPathEnvForTest(probe.env, async () => {
    probe.start();
    try {
      return await fn();
    } finally {
      probe.stop();
    }
  });
}

export async function assertProbesNeverBlocked(
  probe: ColdShellProbe,
  afterReset?: string
): Promise<void> {
  const state = await probe.state();
  if (state.started.length === 0) {
    throw new Error("no login-shell probe ran");
  }
  if (
    afterReset !== undefined &&
    state.startedAfterReset(afterReset).length === 0
  ) {
    throw new Error(`no login-shell probe ran after the "${afterReset}" reset`);
  }
  if (state.unacked.length > 0) {
    throw new Error(
      `a login-shell probe was never released while it ran, so the resolution blocked the event loop (unacknowledged probes: ${state.unacked.join(", ")})`
    );
  }
}
