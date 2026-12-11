import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createNormalizedSession,
  HarnessImportMode,
  type NormalizedInvocationDefinitionEvidence,
} from "@repo/lib/harness/types";
import { afterEach, beforeEach, describe, test } from "vitest";
import { applyLiveSessionSinks } from "../src/main/collectors/engine/collector-manager-live-session-sinks.js";
import { Harness } from "../src/main/collectors/types.js";
import {
  attachDefinitionGitProvenance,
  clearDefinitionGitProvenanceCache,
  DEFINITION_GIT_CACHE_TTL_MS,
  resolveDefinitionGitProvenance,
} from "../src/main/packs/definition-git-provenance.js";
import { createRepoWithOrigin, runGitFixture } from "./helpers/git-fixture.js";

const SKILL_BODY = "---\nname: code-review\n---\nReview only real bugs.\n";
const SKILL_RELATIVE_PATH = ".claude/skills/code-review/SKILL.md";

const tempDirs: string[] = [];

beforeEach(() => {
  clearDefinitionGitProvenanceCache();
});

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function repoWithCommittedSkill(): Promise<{
  repoPath: string;
  fullName: string;
  skillPath: string;
  commit: string;
}> {
  const root = await makeTempDir("iss14299-repo-");
  const { repoPath, fullName } = await createRepoWithOrigin(root, "agents");
  const skillPath = path.join(repoPath, SKILL_RELATIVE_PATH);
  await mkdir(path.dirname(skillPath), { recursive: true });
  await writeFile(skillPath, SKILL_BODY);
  await runGitFixture(["add", SKILL_RELATIVE_PATH], repoPath);
  await runGitFixture(["commit", "-m", "add skill"], repoPath);
  const { stdout } = await runGitFixture(["rev-parse", "HEAD"], repoPath);
  await writeFile(path.join(repoPath, "README.md"), "# agents, again\n");
  await runGitFixture(["commit", "-am", "unrelated"], repoPath);
  return { repoPath, fullName, skillPath, commit: stdout.trim() };
}

function evidenceFor(
  sourcePath: string,
  content: string
): NormalizedInvocationDefinitionEvidence {
  return {
    invocationId: "toolu_skill_1",
    kind: "skill",
    rawName: "code-review",
    normalizedName: "code-review",
    invokedAt: "2026-08-23T09:00:00.000Z",
    content,
    definitionHash: "c".repeat(64),
    normalizerContractVersion: 1,
    definitionFormat: "md",
    sourcePath,
    sourceModifiedAt: "2026-08-23T08:00:00.000Z",
    capturedAt: "2026-08-23T09:00:01.000Z",
  };
}

describe("resolveDefinitionGitProvenance", () => {
  test("a clean committed file records repository, repo path and last-changing commit", async () => {
    const { fullName, skillPath, commit } = await repoWithCommittedSkill();

    const provenance = await resolveDefinitionGitProvenance(
      "git",
      skillPath,
      SKILL_BODY
    );

    assert.deepEqual(provenance, {
      repositoryFullName: fullName,
      repositoryPath: SKILL_RELATIVE_PATH,
      repositoryCommit: commit,
    });
  });

  test("a modified working-tree file records no commit", async () => {
    const { skillPath } = await repoWithCommittedSkill();
    const edited = `${SKILL_BODY}Also check style.\n`;
    await writeFile(skillPath, edited);

    assert.equal(
      await resolveDefinitionGitProvenance("git", skillPath, edited),
      null
    );
  });

  test("bytes that differ from the committed blob record no commit even when the file is clean", async () => {
    const { skillPath } = await repoWithCommittedSkill();

    assert.equal(
      await resolveDefinitionGitProvenance(
        "git",
        skillPath,
        `${SKILL_BODY}drift\n`
      ),
      null
    );
  });

  test("an untracked file records nothing", async () => {
    const { repoPath } = await repoWithCommittedSkill();
    const untracked = path.join(repoPath, ".claude/skills/draft/SKILL.md");
    await mkdir(path.dirname(untracked), { recursive: true });
    await writeFile(untracked, SKILL_BODY);

    assert.equal(
      await resolveDefinitionGitProvenance("git", untracked, SKILL_BODY),
      null
    );
  });

  test("a file outside any git repository records nothing", async () => {
    const dir = await makeTempDir("iss14299-plain-");
    const file = path.join(dir, "SKILL.md");
    await writeFile(file, SKILL_BODY);

    assert.equal(
      await resolveDefinitionGitProvenance("git", file, SKILL_BODY),
      null
    );
  });

  test("a repository without origin falls back to its upstream remote", async () => {
    const { repoPath, skillPath, commit } = await repoWithCommittedSkill();
    await runGitFixture(["remote", "rename", "origin", "upstream"], repoPath);

    const provenance = await resolveDefinitionGitProvenance(
      "git",
      skillPath,
      SKILL_BODY
    );

    assert.equal(provenance?.repositoryFullName, "org/agents");
    assert.equal(provenance?.repositoryCommit, commit);
  });

  test("a checkout landing between the blob check and the log cannot pair one commit's blob with another's log", async () => {
    const { repoPath, skillPath, commit } = await repoWithCommittedSkill();
    const original = (
      await runGitFixture(["rev-parse", "HEAD"], repoPath)
    ).stdout.trim();
    await writeFile(skillPath, `${SKILL_BODY}Second revision.\n`);
    await runGitFixture(["commit", "-am", "revise skill"], repoPath);
    const revised = (
      await runGitFixture(["rev-parse", "HEAD"], repoPath)
    ).stdout.trim();
    await runGitFixture(["checkout", "-q", original], repoPath);
    const binDir = await makeTempDir("iss14299-racing-bin-");
    const racingGit = path.join(binDir, "git");
    await writeFile(
      racingGit,
      `#!/bin/sh\ncase " $* " in *" log "*) git checkout -q ${revised} ;; esac\nexec git "$@"\n`
    );
    await chmod(racingGit, 0o755);

    const provenance = await resolveDefinitionGitProvenance(
      racingGit,
      skillPath,
      SKILL_BODY
    );

    assert.equal(provenance?.repositoryCommit, commit);
  });

  test("a hung git is cut off by the timeout and records nothing", async () => {
    const { skillPath } = await repoWithCommittedSkill();
    const binDir = await makeTempDir("iss14299-bin-");
    const hungGit = path.join(binDir, "git");
    await writeFile(hungGit, "#!/bin/sh\nsleep 30\n");
    await chmod(hungGit, 0o755);

    assert.equal(
      await resolveDefinitionGitProvenance(hungGit, skillPath, SKILL_BODY, 100),
      null
    );
  });
});

describe("attachDefinitionGitProvenance", () => {
  test("a missing git binary leaves every entry intact and unannotated", async () => {
    const { skillPath } = await repoWithCommittedSkill();
    const evidence = [evidenceFor(skillPath, SKILL_BODY)];

    const attached = await attachDefinitionGitProvenance(evidence, {
      resolveGitPath: () =>
        Promise.resolve(path.join(os.tmpdir(), "iss14299-no-such-git")),
    });

    assert.deepEqual(attached, evidence);
  });

  test("a lookup is reused within its TTL and re-resolved after it", async () => {
    const { repoPath, skillPath } = await repoWithCommittedSkill();
    const edited = `${SKILL_BODY}Also check style.\n`;
    await writeFile(skillPath, edited);
    const evidence = [evidenceFor(skillPath, edited)];
    const deps = (now: number) => ({
      resolveGitPath: () => Promise.resolve("git"),
      now: () => now,
    });

    const dirty = await attachDefinitionGitProvenance(evidence, deps(1000));
    assert.equal(dirty[0]?.gitProvenance, undefined);
    await runGitFixture(["commit", "-am", "edit skill"], repoPath);

    const cached = await attachDefinitionGitProvenance(evidence, deps(1001));
    assert.equal(cached[0]?.gitProvenance, undefined);
    const expired = await attachDefinitionGitProvenance(
      evidence,
      deps(1000 + DEFINITION_GIT_CACHE_TTL_MS)
    );
    assert.equal(
      expired[0]?.gitProvenance?.repositoryPath,
      SKILL_RELATIVE_PATH
    );
  });

  test("a byte-level edit that keeps the normalized definition hash does not reuse the cached proof", async () => {
    const { skillPath } = await repoWithCommittedSkill();
    const deps = (now: number) => ({
      resolveGitPath: () => Promise.resolve("git"),
      now: () => now,
    });

    const committed = await attachDefinitionGitProvenance(
      [evidenceFor(skillPath, SKILL_BODY)],
      deps(1000)
    );
    assert.equal(
      committed[0]?.gitProvenance?.repositoryPath,
      SKILL_RELATIVE_PATH
    );
    const crlfBody = SKILL_BODY.replaceAll("\n", "\r\n");
    await writeFile(skillPath, crlfBody);

    const edited = await attachDefinitionGitProvenance(
      [evidenceFor(skillPath, crlfBody)],
      deps(1001)
    );
    assert.equal(edited[0]?.gitProvenance, undefined);
  });

  test("a git path that cannot be resolved leaves every entry intact", async () => {
    const evidence = [evidenceFor("SKILL.md", SKILL_BODY)];

    const attached = await attachDefinitionGitProvenance(evidence, {
      resolveGitPath: () => Promise.reject(new Error("no login shell")),
    });

    assert.deepEqual(attached, evidence);
  });
});

describe("applyLiveSessionSinks", () => {
  test("a live capture carries git provenance through the default resolver", async () => {
    const { fullName, skillPath, commit } = await repoWithCommittedSkill();
    await utimes(
      skillPath,
      new Date("2026-08-23T08:00:00.000Z"),
      new Date("2026-08-23T08:00:00.000Z")
    );
    const session = createNormalizedSession({ sessionId: "iss14299-live" });

    await applyLiveSessionSinks({
      session,
      harness: Harness.Claude,
      source: "transcript.jsonl",
      viaWatcher: true,
      lowDutyImport: false,
      generationIsCurrent: false,
      changedPaths: undefined,
      captureDefinitionEvidence: (_session, options) => {
        assert.equal(options.importMode, HarnessImportMode.LiveWatcher);
        return [evidenceFor(skillPath, SKILL_BODY)];
      },
      log: () => undefined,
    });

    assert.deepEqual(session.invocationDefinitionEvidence?.[0]?.gitProvenance, {
      repositoryFullName: fullName,
      repositoryPath: SKILL_RELATIVE_PATH,
      repositoryCommit: commit,
    });
  });
});
