import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  TRACER_PRELOAD_TOKENS,
  withoutTracerPreload,
} from "@repo/vitest-config/tracer-preload-tokens.mjs";
import { afterAll, describe, expect, it } from "vitest";

const APP_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "..", "..");
const TSX = path.join(REPO_ROOT, "node_modules", ".bin", "tsx");
const PROBE = path.join(
  APP_ROOT,
  "__tests__",
  "support",
  "vitest-config-root-probe.mts"
);
const PROBE_TIMEOUT_MS = 60_000;

const foreignCwd = realpathSync(
  mkdtempSync(path.join(tmpdir(), "vitest-root-anchor-"))
);

afterAll(() => {
  rmSync(foreignCwd, { recursive: true, force: true });
});

const PROBE_ENV = withoutTracerPreload(process.env);

function rootReportedFrom(
  foreignDirectory: string,
  configName: string
): string {
  return execFileSync(TSX, [PROBE, configName], {
    cwd: foreignDirectory,
    encoding: "utf8",
    env: PROBE_ENV,
    timeout: PROBE_TIMEOUT_MS,
  }).trim();
}

describe("apps/api Vitest configs anchor their own root (ISS-8174)", () => {
  it.each([
    "vitest.config.mts",
    "vitest.config.integration.mts",
    "vitest.config.compatibility.mts",
  ])("%s roots at the package even when launched elsewhere", (configName) => {
    expect(rootReportedFrom(foreignCwd, configName)).toBe(APP_ROOT);
  });

  it("does not hand the child CI's tracer preload, which it cannot resolve", () => {
    const poisoned = {
      ...process.env,
      NODE_OPTIONS: `${TRACER_PRELOAD_TOKENS.join(" ")} --max-old-space-size=4096`,
    };

    expect(() =>
      execFileSync(TSX, [PROBE, "vitest.config.mts"], {
        cwd: foreignCwd,
        encoding: "utf8",
        env: poisoned,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: PROBE_TIMEOUT_MS,
      })
    ).toThrow();

    expect(withoutTracerPreload(poisoned).NODE_OPTIONS).toBe(
      "--max-old-space-size=4096"
    );
    expect(
      execFileSync(TSX, [PROBE, "vitest.config.mts"], {
        cwd: foreignCwd,
        encoding: "utf8",
        env: withoutTracerPreload(poisoned),
        timeout: PROBE_TIMEOUT_MS,
      }).trim()
    ).toBe(APP_ROOT);
  });

  it("would notice a cwd-derived root — the probe reports the launch cwd", () => {
    expect(foreignCwd).not.toBe(APP_ROOT);
    expect(
      execFileSync(TSX, ["--eval", "process.stdout.write(process.cwd())"], {
        cwd: foreignCwd,
        encoding: "utf8",
        env: PROBE_ENV,
        timeout: PROBE_TIMEOUT_MS,
      }).trim()
    ).toBe(foreignCwd);
  });
});
