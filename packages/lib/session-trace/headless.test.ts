import { describe, expect, it } from "vitest";
import { HarnessValues } from "../harness/types.js";
import {
  classifyEntrypoint,
  EntrypointClass,
  isHeadlessEntrypoint,
  isHeadlessSession,
  KNOWN_INTERACTIVE_ENTRYPOINTS,
} from "./headless.js";

describe("FEA-2870: isHeadlessSession", () => {
  it("flags SDK-launched sessions as headless", () => {
    expect(isHeadlessSession({ entrypoint: "sdk-ts" })).toBe(true);
  });

  it("flags bypassPermissions sessions as headless", () => {
    expect(isHeadlessSession({ permissionMode: "bypassPermissions" })).toBe(
      true
    );
  });

  it("treats interactive CLI / default permissions as NOT headless", () => {
    expect(
      isHeadlessSession({ entrypoint: "cli", permissionMode: "default" })
    ).toBe(false);
    expect(isHeadlessSession({ entrypoint: "codex" })).toBe(false);
    expect(
      isHeadlessSession({ entrypoint: "cli", permissionMode: "plan" })
    ).toBe(false);
  });

  it("handles null/undefined signals without throwing", () => {
    expect(isHeadlessSession({})).toBe(false);
    expect(isHeadlessSession({ entrypoint: null, permissionMode: null })).toBe(
      false
    );
  });
});

describe("FEA-3616: SDK/exec autonomous entrypoint family is fully covered", () => {
  it.each([
    "sdk-ts",
    "sdk-cli",
    "codex_exec",
    "codex-exec",
    "claude-codex-exec",
    "some-exec-runner",
    "SDK-TS",
  ])("flags autonomous entrypoint %s as headless", (entrypoint) => {
    expect(isHeadlessEntrypoint(entrypoint)).toBe(true);
    expect(isHeadlessSession({ entrypoint })).toBe(true);
  });

  it.each([
    "cli",
    "codex-tui",
    "codex_cli_rs",
    "codex_vscode",
    "codex",
    "codex_sdk_ts",
  ])("keeps genuine interactive entrypoint %s NOT headless", (entrypoint) => {
    expect(isHeadlessEntrypoint(entrypoint)).toBe(false);
    expect(isHeadlessSession({ entrypoint })).toBe(false);
  });

  it("an interactive entrypoint with bypassPermissions is still headless", () => {
    expect(
      isHeadlessSession({
        entrypoint: "cli",
        permissionMode: "bypassPermissions",
      })
    ).toBe(true);
  });

  it("isHeadlessEntrypoint tolerates null/undefined", () => {
    expect(isHeadlessEntrypoint(null)).toBe(false);
    expect(isHeadlessEntrypoint(undefined)).toBe(false);
  });
});

const ENTRYPOINT_CLASSIFICATIONS: readonly [
  string | null | undefined,
  EntrypointClass,
][] = [
  ["sdk-ts", EntrypointClass.Headless],
  ["sdk-cli", EntrypointClass.Headless],
  ["codex_exec", EntrypointClass.Headless],
  ["claude-codex-exec", EntrypointClass.Headless],
  ["SDK-TS", EntrypointClass.Headless],
  ["cli", EntrypointClass.KnownInteractive],
  ["claude", EntrypointClass.KnownInteractive],
  ["claude-desktop", EntrypointClass.KnownInteractive],
  ["codex", EntrypointClass.KnownInteractive],
  ["codex-tui", EntrypointClass.KnownInteractive],
  ["codex_cli_rs", EntrypointClass.KnownInteractive],
  ["codex_vscode", EntrypointClass.KnownInteractive],
  ["codex_sdk_ts", EntrypointClass.KnownInteractive],
  ["copilot", EntrypointClass.KnownInteractive],
  ["cursor", EntrypointClass.KnownInteractive],
  ["opencode", EntrypointClass.KnownInteractive],
  ["vscode", EntrypointClass.KnownInteractive],
  ["Codex Desktop", EntrypointClass.KnownInteractive],
  ["sdkcli", EntrypointClass.UnrecognizedInteractive],
  ["amp-cli", EntrypointClass.UnrecognizedInteractive],
  [null, EntrypointClass.Absent],
  [undefined, EntrypointClass.Absent],
  ["", EntrypointClass.Absent],
];

describe("ISS-7260: entrypoint classification separates decided from defaulted", () => {
  it.each(ENTRYPOINT_CLASSIFICATIONS)(
    "classifies %s as %s",
    (entrypoint, expected) => {
      expect(classifyEntrypoint(entrypoint)).toBe(expected);
    }
  );

  it.each(ENTRYPOINT_CLASSIFICATIONS)(
    "keeps isHeadlessEntrypoint(%s) exactly the Headless member",
    (entrypoint, expected) => {
      expect(isHeadlessEntrypoint(entrypoint)).toBe(
        expected === EntrypointClass.Headless
      );
    }
  );

  it("an unrecognized entrypoint still defaults to interactive, and a headless one does not", () => {
    expect(isHeadlessSession({ entrypoint: "sdkcli" })).toBe(false);
    expect(isHeadlessSession({ entrypoint: "sdk-cli" })).toBe(true);
  });

  it("the interactive census can never contain a value the headless rules match", () => {
    for (const entrypoint of KNOWN_INTERACTIVE_ENTRYPOINTS) {
      expect(classifyEntrypoint(entrypoint)).toBe(
        EntrypointClass.KnownInteractive
      );
    }
  });

  it("every harness's own stamped default is a censused value", () => {
    for (const harness of HarnessValues) {
      expect(classifyEntrypoint(harness)).toBe(
        EntrypointClass.KnownInteractive
      );
    }
  });

  it("permissionMode alone still marks a KNOWN interactive entrypoint headless", () => {
    expect(classifyEntrypoint("cli")).toBe(EntrypointClass.KnownInteractive);
    expect(
      isHeadlessSession({
        entrypoint: "cli",
        permissionMode: "bypassPermissions",
      })
    ).toBe(true);
  });
});
