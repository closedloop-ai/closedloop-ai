import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkPreflightNode,
  evaluateNodeSupport,
  findDependencyCruiserManifest,
  resolveRepoRootFrom,
} from "../scripts/assert-supported-node.mjs";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(testDirectory, "..");
const desktopScriptsDirectory = path.join(desktopDirectory, "scripts");
const repoRoot = path.resolve(desktopDirectory, "..", "..");

const DEPCRUISE_RANGE_AT_FILING = "^22||^24||>=26";
const UNSUPPORTED_NODE_AT_FILING = "25.9.0";
const BOUNDARY_SCRIPT_NAME = "assert:design-system-boundary";
const GUARD_COMMAND = "node scripts/assert-supported-node.mjs";
const CRUISE_COMMAND = "node scripts/assert-design-system-boundary.mjs";

function readJson(filePath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function boundaryScriptCommands(): string[] {
  const manifest = readJson(path.join(desktopDirectory, "package.json"));
  const scripts = manifest.scripts as Record<string, string>;
  return scripts[BOUNDARY_SCRIPT_NAME].split("&&").map((part) => part.trim());
}

function installedDepcruiseRange(): string {
  const manifestPath = findDependencyCruiserManifest(desktopScriptsDirectory);
  if (!manifestPath) {
    throw new Error(
      "dependency-cruiser is not installed, so the range these tests reconcile against cannot be read"
    );
  }
  const manifest = readJson(manifestPath);
  const engines = manifest.engines as { node: string };
  return engines.node;
}

const scratchRoots: string[] = [];

afterEach(() => {
  while (scratchRoots.length > 0) {
    rmSync(scratchRoots.pop() as string, { recursive: true, force: true });
  }
});

function scratchTree(manifestBody: string | null, pinned: string) {
  const root = mkdtempSync(path.join(tmpdir(), "iss7074-"));
  scratchRoots.push(root);
  const scripts = path.join(root, "apps", "desktop", "scripts");
  mkdirSync(scripts, { recursive: true });
  writeFileSync(path.join(root, ".nvmrc"), `${pinned}\n`);
  if (manifestBody !== null) {
    const depcruiseDir = path.join(
      root,
      "apps",
      "desktop",
      "node_modules",
      "dependency-cruiser"
    );
    mkdirSync(depcruiseDir, { recursive: true });
    writeFileSync(path.join(depcruiseDir, "package.json"), manifestBody);
  }
  return { root, scripts };
}

describe("ISS-7074: evaluateNodeSupport decides only what it can prove", () => {
  it("rejects the Node line that blocked two lanes", () => {
    expect(
      evaluateNodeSupport(UNSUPPORTED_NODE_AT_FILING, DEPCRUISE_RANGE_AT_FILING)
    ).toBe("unsupported");
  });

  it.each(["24.18.1", "v24.18.1", "22.14.0", "26.0.0", "27.1.0"])(
    "accepts %s",
    (version) => {
      expect(evaluateNodeSupport(version, DEPCRUISE_RANGE_AT_FILING)).toBe(
        "supported"
      );
    }
  );

  it("rejects a version below every term's floor", () => {
    expect(evaluateNodeSupport("20.19.0", DEPCRUISE_RANGE_AT_FILING)).toBe(
      "unsupported"
    );
  });

  it("treats a caret term as bounded above by the next major", () => {
    expect(evaluateNodeSupport("23.0.0", "^22")).toBe("unsupported");
    expect(evaluateNodeSupport("22.99.99", "^22")).toBe("supported");
  });

  it("honours the patch floor of a fully-specified term", () => {
    expect(evaluateNodeSupport("24.17.0", "^24.18.0")).toBe("unsupported");
    expect(evaluateNodeSupport("24.18.1", "^24.18.0")).toBe("supported");
  });

  it("is undecidable when an unmatched range contains a term it cannot parse", () => {
    expect(evaluateNodeSupport("25.9.0", "^22||~24||>=26")).toBe("undecidable");
  });

  it("still decides when a parseable term matches despite an unparseable sibling", () => {
    expect(evaluateNodeSupport("24.18.1", "~22||^24")).toBe("supported");
  });

  it.each(["", "   ", "not-a-range"])(
    "is undecidable for the unusable range %j",
    (range) => {
      expect(evaluateNodeSupport("25.9.0", range)).toBe("undecidable");
    }
  );

  it("is undecidable for an unparseable node version", () => {
    expect(evaluateNodeSupport("nightly", DEPCRUISE_RANGE_AT_FILING)).toBe(
      "undecidable"
    );
  });

  it.each([
    ["24.18.1-rc.0", DEPCRUISE_RANGE_AT_FILING],
    ["26.0.0-rc.1", DEPCRUISE_RANGE_AT_FILING],
    ["v24.18.1-rc.0", DEPCRUISE_RANGE_AT_FILING],
    ["25.0.0-nightly20260101abcdef", DEPCRUISE_RANGE_AT_FILING],
    ["22.14.0-rc.0", "^22"],
    ["24.18.1-rc.0", "^24"],
    ["27.0.0-rc.0", ">=26"],
  ])("refuses the prerelease %s against %s", (version, range) => {
    expect(evaluateNodeSupport(version, range)).toBe("unsupported");
  });

  it.each(["^24.18.1-rc.0", ">=24.0.0-rc.0", "^22||>=26.0.0-rc.1"])(
    "is undecidable for a prerelease against the term %s",
    (range) => {
      expect(evaluateNodeSupport("24.18.1-rc.0", range)).toBe("undecidable");
    }
  );

  it("still accepts a release carrying build metadata", () => {
    expect(
      evaluateNodeSupport("24.18.1+build.1", DEPCRUISE_RANGE_AT_FILING)
    ).toBe("supported");
  });

  it("is undecidable for a version with unparseable trailing text", () => {
    expect(
      evaluateNodeSupport("24.18.1garbage", DEPCRUISE_RANGE_AT_FILING)
    ).toBe("undecidable");
  });
});

describe("ISS-7074: checkPreflightNode reads the real installed toolchain", () => {
  it("refuses the filing Node and names the pinned version as the remedy", () => {
    const pinned = readFileSync(path.join(repoRoot, ".nvmrc"), "utf8").trim();
    const result = checkPreflightNode({
      nodeVersion: UNSUPPORTED_NODE_AT_FILING,
      scriptDirectory: desktopScriptsDirectory,
      repoRoot,
    });

    expect(result.verdict).toBe("unsupported");
    expect(result.message).toContain(UNSUPPORTED_NODE_AT_FILING);
    expect(result.message).toContain(pinned);
    expect(result.message).toContain(".nvmrc");
  });

  it("passes the version the repo pins, and emits no message", () => {
    const pinned = readFileSync(path.join(repoRoot, ".nvmrc"), "utf8").trim();
    const result = checkPreflightNode({
      nodeVersion: pinned,
      scriptDirectory: desktopScriptsDirectory,
      repoRoot,
    });

    expect(result.verdict).toBe("supported");
    expect(result.message).toBeNull();
  });

  it("fails open when dependency-cruiser is not installed", () => {
    const result = checkPreflightNode({
      nodeVersion: UNSUPPORTED_NODE_AT_FILING,
      scriptDirectory: path.join(repoRoot, "does-not-exist"),
      repoRoot,
    });

    expect(result.verdict).toBe("undecidable");
    expect(result.message).toBeNull();
  });

  it.each([
    ["malformed JSON", "{ not json"],
    ["no engines block", '{"name":"dependency-cruiser"}'],
    ["no engines.node", '{"engines":{}}'],
    ["a blank engines.node", '{"engines":{"node":"   "}}'],
    ["a non-string engines.node", '{"engines":{"node":24}}'],
  ])("fails open on a manifest with %s", (_label, body) => {
    const { root, scripts } = scratchTree(body, "24.18.1");

    const result = checkPreflightNode({
      nodeVersion: UNSUPPORTED_NODE_AT_FILING,
      scriptDirectory: scripts,
      repoRoot: root,
    });

    expect(result.verdict).toBe("undecidable");
    expect(result.message).toBeNull();
  });

  it("reads the range from the manifest it finds, not from a copy of its own", () => {
    const { root, scripts } = scratchTree(
      '{"engines":{"node":"^99"}}',
      "99.0.1"
    );

    expect(
      checkPreflightNode({
        nodeVersion: "99.0.1",
        scriptDirectory: scripts,
        repoRoot: root,
      }).verdict
    ).toBe("supported");
    expect(
      checkPreflightNode({
        nodeVersion: "24.18.1",
        scriptDirectory: scripts,
        repoRoot: root,
      }).verdict
    ).toBe("unsupported");
  });
});

describe("ISS-7074: the shipped entrypoint wiring", () => {
  it("derives the repo root that actually holds .nvmrc", () => {
    expect(resolveRepoRootFrom(desktopScriptsDirectory)).toBe(repoRoot);
    expect(() =>
      readFileSync(
        path.join(resolveRepoRootFrom(desktopScriptsDirectory), ".nvmrc"),
        "utf8"
      )
    ).not.toThrow();
  });

  it("exits 1 and names the pinned version when the manifest refuses this Node", () => {
    const { root, scripts } = scratchTree(
      '{"engines":{"node":"^1"}}',
      "24.18.1"
    );
    const scriptCopy = path.join(scripts, "assert-supported-node.mjs");
    copyFileSync(
      path.join(desktopScriptsDirectory, "assert-supported-node.mjs"),
      scriptCopy
    );

    let status = 0;
    let stderr = "";
    try {
      execFileSync(process.execPath, [scriptCopy], { encoding: "utf8" });
    } catch (error) {
      const failure = error as { status?: number; stderr?: string };
      status = failure.status ?? 0;
      stderr = failure.stderr ?? "";
    }

    expect(status).toBe(1);
    expect(stderr).toContain("24.18.1");
    expect(stderr).toContain(".nvmrc");
    expect(stderr).toContain(process.versions.node);
    expect(readFileSync(path.join(root, ".nvmrc"), "utf8").trim()).toBe(
      "24.18.1"
    );
  });

  it("exits 0 silently when the manifest accepts this Node", () => {
    const { scripts } = scratchTree('{"engines":{"node":">=0"}}', "24.18.1");
    const scriptCopy = path.join(scripts, "assert-supported-node.mjs");
    copyFileSync(
      path.join(desktopScriptsDirectory, "assert-supported-node.mjs"),
      scriptCopy
    );

    const stdout = execFileSync(process.execPath, [scriptCopy], {
      encoding: "utf8",
    });

    expect(stdout).toBe("");
  });
});

describe("ISS-7074: the boundary gate is diagnosed, never removed", () => {
  it("runs the node guard before the cruise, and still runs the cruise", () => {
    const commands = boundaryScriptCommands();
    const guardIndex = commands.findIndex((command) =>
      command.startsWith(GUARD_COMMAND)
    );
    const cruiseIndex = commands.indexOf(CRUISE_COMMAND);

    expect(guardIndex).toBeGreaterThanOrEqual(0);
    expect(cruiseIndex).toBeGreaterThanOrEqual(0);
    expect(guardIndex).toBeLessThan(cruiseIndex);
  });

  it("keeps the boundary gate inside test:preflight", () => {
    const manifest = readJson(path.join(desktopDirectory, "package.json"));
    const scripts = manifest.scripts as Record<string, string>;

    expect(scripts["test:preflight"]).toContain(BOUNDARY_SCRIPT_NAME);
    expect(scripts.test).toContain("test:preflight");
  });
});

describe("ISS-7074: the pinned Node must be one the desktop toolchain accepts", () => {
  it("pins an .nvmrc version dependency-cruiser will run on", () => {
    const pinned = readFileSync(path.join(repoRoot, ".nvmrc"), "utf8").trim();

    expect(evaluateNodeSupport(pinned, installedDepcruiseRange())).toBe(
      "supported"
    );
  });
});
