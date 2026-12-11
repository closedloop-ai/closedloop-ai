import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import { afterEach, beforeEach, describe, it } from "vitest";
import {
  createInstallOperation,
  type InstallOperationDeps,
} from "../src/main/agent-component-install/install-operation.js";
import type { RecordedInstall } from "../src/main/agent-component-install/install-targets.js";
import type { DefinitionCollectorRoots } from "../src/main/packs/definition-discovery.js";
import {
  AgentComponentInstallDiskState,
  AgentComponentInstallFailure,
} from "../src/shared/agent-component-install-contract.js";

const REVISION_TEXT = "---\nname: reviewer\n---\nReview carefully.\n";
const DISK_TEXT = "---\nname: reviewer\n---\nOlder body.\n";

let home: string;
let claudeHome: string;
let openCodeHome: string;
let project: string;
let outside: string;

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function roots(): DefinitionCollectorRoots {
  return {
    skillRoots: [
      { dir: path.join(claudeHome, "skills"), harness: Harness.Claude },
      { dir: project, projectPath: project },
    ],
    claudeRoots: [
      { dir: claudeHome, harness: Harness.Claude },
      { dir: path.join(project, ".claude"), projectPath: project },
    ],
    openCodeRoots: [{ dir: openCodeHome, harness: Harness.Opencode }],
  };
}

function operation(recorded: RecordedInstall[] = []) {
  const rescans: number[] = [];
  const deps: InstallOperationDeps = {
    resolveRoots: () => Promise.resolve(roots()),
    readRecorded: () => Promise.resolve(recorded),
    requestRescan: () => rescans.push(1),
  };
  return { op: createInstallOperation(deps), rescans };
}

function subagentRevision(content = REVISION_TEXT) {
  return {
    kind: AgentComponentKind.Subagent,
    componentKey: "reviewer",
    harness: Harness.Claude,
    content,
    hash: sha256(content),
  };
}

function recordedAt(installPath: string): RecordedInstall {
  return {
    installPath,
    scope: ComponentScope.User,
    harness: Harness.Claude,
    projectPath: null,
  };
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(path.join(os.tmpdir(), "cl-install-")));
  claudeHome = path.join(home, ".claude");
  openCodeHome = path.join(home, ".config", "opencode");
  project = path.join(home, "project");
  outside = path.join(home, "outside");
  for (const dir of [claudeHome, openCodeHome, project, outside]) {
    await mkdir(dir, { recursive: true });
  }
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("inspect", () => {
  it("offers only the recorded install when the collector recorded one (R3)", async () => {
    const file = path.join(claudeHome, "agents", "reviewer.md");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, DISK_TEXT);
    const { op } = operation([recordedAt(file)]);

    const result = await op.inspect(subagentRevision());

    assert.deepEqual(result, {
      ok: true,
      targets: [
        {
          path: file,
          scope: ComponentScope.User,
          harness: Harness.Claude,
          projectPath: null,
          recorded: true,
          disk: AgentComponentInstallDiskState.Differs,
          diskHash: sha256(DISK_TEXT),
          diskContent: DISK_TEXT,
        },
      ],
    });
  });

  it("offers an OpenCode install recorded under the singular agent/ dir the collector also reads, and no second copy", async () => {
    const file = path.join(openCodeHome, "agent", "reviewer.md");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, DISK_TEXT);
    const { op } = operation([
      { ...recordedAt(file), harness: Harness.Opencode },
    ]);

    const result = await op.inspect({
      ...subagentRevision(),
      harness: Harness.Opencode,
    });

    assert.ok(result.ok);
    assert.deepEqual(
      result.targets.map((t) => [t.path, t.recorded]),
      [[file, true]]
    );
  });

  it("still refuses a Claude install recorded under a singular agent/ dir, which Claude's collector never reads", async () => {
    const file = path.join(claudeHome, "agent", "reviewer.md");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, DISK_TEXT);
    const { op } = operation([recordedAt(file)]);

    const result = await op.inspect(subagentRevision());

    assert.ok(result.ok);
    assert.ok(result.targets.every((t) => t.path !== file && !t.recorded));
  });

  it("offers the known locations for the kind and harness when nothing is recorded", async () => {
    const { op } = operation();

    const result = await op.inspect(subagentRevision());

    assert.ok(result.ok);
    assert.deepEqual(
      result.targets.map((t) => [t.path, t.scope, t.recorded, t.disk]),
      [
        [
          path.join(claudeHome, "agents", "reviewer.md"),
          ComponentScope.User,
          false,
          AgentComponentInstallDiskState.Missing,
        ],
        [
          path.join(project, ".claude", "agents", "reviewer.md"),
          ComponentScope.Project,
          false,
          AgentComponentInstallDiskState.Missing,
        ],
      ]
    );
  });

  it("offers every harness's locations when the component is used by several", async () => {
    const { op } = operation();

    const result = await op.inspect({
      ...subagentRevision(),
      harness: Harness.Both,
    });

    assert.ok(result.ok);
    assert.ok(
      result.targets.some(
        (t) => t.path === path.join(openCodeHome, "agents", "reviewer.md")
      )
    );
  });

  it("reports a file that already matches the revision as the same", async () => {
    const file = path.join(claudeHome, "agents", "reviewer.md");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, REVISION_TEXT);
    const { op } = operation([recordedAt(file)]);

    const result = await op.inspect(subagentRevision());

    assert.ok(result.ok);
    assert.equal(result.targets[0]?.disk, AgentComponentInstallDiskState.Same);
  });

  it("places a skill's SKILL.md under the skills root, and only that file", async () => {
    const { op } = operation();

    const result = await op.inspect({
      ...subagentRevision(),
      kind: AgentComponentKind.Skill,
    });

    assert.ok(result.ok);
    assert.deepEqual(
      result.targets.map((t) => t.path),
      [
        path.join(claudeHome, "skills", "reviewer", "SKILL.md"),
        path.join(project, ".claude", "skills", "reviewer", "SKILL.md"),
      ]
    );
  });

  it("offers no new location for a name that is not one plain path segment", async () => {
    const { op } = operation();
    for (const componentKey of ["../escape", "a/b", "..", ".hidden", "x\0y"]) {
      const result = await op.inspect({ ...subagentRevision(), componentKey });
      assert.deepEqual(result, { ok: true, targets: [] }, componentKey);
    }
  });

  it("refuses a body that does not hash to the revision", async () => {
    const { op } = operation();

    const result = await op.inspect({
      ...subagentRevision(),
      content: REVISION_TEXT.slice(0, 10),
    });

    assert.deepEqual(result, {
      ok: false,
      reason: AgentComponentInstallFailure.IncompleteRevision,
    });
  });
});

describe("path validation", () => {
  it("ignores a recorded path outside every known root", async () => {
    const file = path.join(outside, "agents", "reviewer.md");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, DISK_TEXT);
    const { op } = operation([recordedAt(file)]);

    const inspected = await op.inspect(subagentRevision());
    const installed = await op.install({
      ...subagentRevision(),
      targetPath: file,
      expectedDiskHash: sha256(DISK_TEXT),
    });

    assert.ok(inspected.ok);
    assert.ok(inspected.targets.every((t) => t.path !== file));
    assert.deepEqual(installed, {
      ok: false,
      reason: AgentComponentInstallFailure.UnknownTarget,
    });
    assert.equal(await readFile(file, "utf8"), DISK_TEXT);
  });

  it("refuses a traversal path even when it lexically starts in a root", async () => {
    const traversal = `${claudeHome}/agents/../../outside/reviewer.md`;
    const { op } = operation([recordedAt(traversal)]);

    const result = await op.install({
      ...subagentRevision(),
      targetPath: traversal,
      expectedDiskHash: null,
    });

    assert.deepEqual(result, {
      ok: false,
      reason: AgentComponentInstallFailure.UnknownTarget,
    });
    await assert.rejects(readFile(path.join(outside, "reviewer.md")));
  });

  it("refuses a target whose directory is a symlink out of the root", async () => {
    await symlink(outside, path.join(claudeHome, "agents"));
    const target = path.join(claudeHome, "agents", "reviewer.md");
    const { op } = operation();

    const inspected = await op.inspect(subagentRevision());
    const installed = await op.install({
      ...subagentRevision(),
      targetPath: target,
      expectedDiskHash: null,
    });

    assert.ok(inspected.ok);
    assert.ok(inspected.targets.every((t) => t.path !== target));
    assert.deepEqual(installed, {
      ok: false,
      reason: AgentComponentInstallFailure.UnsafeTarget,
    });
    assert.deepEqual(await readdir(outside), []);
  });

  it("refuses a target file that is itself a symlink", async () => {
    const elsewhere = path.join(outside, "victim.md");
    await writeFile(elsewhere, DISK_TEXT);
    const target = path.join(claudeHome, "agents", "reviewer.md");
    await mkdir(path.dirname(target), { recursive: true });
    await symlink(elsewhere, target);
    const { op } = operation([recordedAt(target)]);

    const result = await op.install({
      ...subagentRevision(),
      targetPath: target,
      expectedDiskHash: sha256(DISK_TEXT),
    });

    assert.deepEqual(result, {
      ok: false,
      reason: AgentComponentInstallFailure.UnsafeTarget,
    });
    assert.equal(await readFile(elsewhere, "utf8"), DISK_TEXT);
  });

  it("refuses a recorded path the collector could not have read a subagent from", async () => {
    const memory = path.join(claudeHome, "CLAUDE.md");
    await writeFile(memory, DISK_TEXT);
    const { op } = operation([recordedAt(memory)]);

    const inspected = await op.inspect(subagentRevision());
    const installed = await op.install({
      ...subagentRevision(),
      targetPath: memory,
      expectedDiskHash: sha256(DISK_TEXT),
    });

    assert.ok(inspected.ok);
    assert.ok(inspected.targets.every((t) => t.path !== memory));
    assert.deepEqual(installed, {
      ok: false,
      reason: AgentComponentInstallFailure.UnknownTarget,
    });
    assert.equal(await readFile(memory, "utf8"), DISK_TEXT);
  });

  it("offers nothing in a project directory that no longer exists, and never recreates it", async () => {
    await rm(project, { recursive: true, force: true });
    const target = path.join(project, ".claude", "agents", "reviewer.md");
    const { op } = operation();

    const inspected = await op.inspect(subagentRevision());
    const installed = await op.install({
      ...subagentRevision(),
      targetPath: target,
      expectedDiskHash: null,
    });

    assert.ok(inspected.ok);
    assert.ok(inspected.targets.every((t) => t.path !== target));
    assert.deepEqual(installed, {
      ok: false,
      reason: AgentComponentInstallFailure.UnsafeTarget,
    });
    await assert.rejects(stat(project));
  });

  it("does not read an oversized existing file into memory to compare it", async () => {
    const file = path.join(claudeHome, "agents", "reviewer.md");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "");
    await truncate(file, 33 * 1024 * 1024);
    const { op } = operation([recordedAt(file)]);

    const inspected = await op.inspect(subagentRevision());

    assert.deepEqual(inspected, { ok: true, targets: [] });
  });

  it("refuses a malformed payload", async () => {
    const { op } = operation();
    for (const malformed of [
      undefined,
      {},
      { ...subagentRevision(), kind: AgentComponentKind.Mcp },
      { ...subagentRevision(), hash: "not-a-hash" },
      { ...subagentRevision(), extra: true },
      { ...subagentRevision(), targetPath: "", expectedDiskHash: null },
    ]) {
      const result = await op.install(malformed);
      assert.deepEqual(result, {
        ok: false,
        reason: AgentComponentInstallFailure.InvalidRequest,
      });
    }
  });
});

describe("install", () => {
  it("creates a missing definition and asks for a rescan", async () => {
    const target = path.join(claudeHome, "agents", "reviewer.md");
    const { op, rescans } = operation();

    const result = await op.install({
      ...subagentRevision(),
      targetPath: target,
      expectedDiskHash: null,
    });

    assert.deepEqual(result, { ok: true, path: target });
    assert.equal(await readFile(target, "utf8"), REVISION_TEXT);
    assert.deepEqual(rescans, [1]);
  });

  it("replaces a differing file atomically, keeping its mode and leaving no temp file", async () => {
    const target = path.join(claudeHome, "agents", "reviewer.md");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, DISK_TEXT);
    await chmod(target, 0o600);
    const { op } = operation([recordedAt(target)]);

    const result = await op.install({
      ...subagentRevision(),
      targetPath: target,
      expectedDiskHash: sha256(DISK_TEXT),
    });

    assert.deepEqual(result, { ok: true, path: target });
    assert.equal(await readFile(target, "utf8"), REVISION_TEXT);
    // biome-ignore lint/suspicious/noBitwiseOperators: a POSIX mode mask
    assert.equal((await stat(target)).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(path.dirname(target)), ["reviewer.md"]);
  });

  it("refuses to overwrite bytes the user did not confirm (R4)", async () => {
    const target = path.join(claudeHome, "agents", "reviewer.md");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, DISK_TEXT);
    const { op, rescans } = operation([recordedAt(target)]);

    const unconfirmed = await op.install({
      ...subagentRevision(),
      targetPath: target,
      expectedDiskHash: null,
    });
    const stale = await op.install({
      ...subagentRevision(),
      targetPath: target,
      expectedDiskHash: sha256("what the user saw earlier"),
    });

    for (const result of [unconfirmed, stale]) {
      assert.deepEqual(result, {
        ok: false,
        reason: AgentComponentInstallFailure.DiskChanged,
      });
    }
    assert.equal(await readFile(target, "utf8"), DISK_TEXT);
    assert.deepEqual(rescans, []);
  });

  it("refuses a file that appeared after the user confirmed installing into no file", async () => {
    const target = path.join(claudeHome, "agents", "reviewer.md");
    const { op } = operation();
    const confirmed = await op.inspect(subagentRevision());
    assert.ok(confirmed.ok);
    assert.equal(
      confirmed.targets[0]?.disk,
      AgentComponentInstallDiskState.Missing
    );
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, DISK_TEXT);

    const result = await op.install({
      ...subagentRevision(),
      targetPath: target,
      expectedDiskHash: confirmed.targets[0]?.diskHash ?? null,
    });

    assert.deepEqual(result, {
      ok: false,
      reason: AgentComponentInstallFailure.DiskChanged,
    });
    assert.equal(await readFile(target, "utf8"), DISK_TEXT);
  });

  it("lets only one of two installs to the same new file land", async () => {
    const target = path.join(claudeHome, "agents", "reviewer.md");
    const { op } = operation();
    const other = "---\nname: reviewer\n---\nA different body.\n";

    const results = await Promise.all([
      op.install({
        ...subagentRevision(),
        targetPath: target,
        expectedDiskHash: null,
      }),
      op.install({
        ...subagentRevision(other),
        targetPath: target,
        expectedDiskHash: null,
      }),
    ]);

    assert.deepEqual(results, [
      { ok: true, path: target },
      { ok: false, reason: AgentComponentInstallFailure.DiskChanged },
    ]);
    assert.equal(await readFile(target, "utf8"), REVISION_TEXT);
  });
});
