import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentComponentInvocationEvidenceClass } from "@repo/api/src/types/agent-component-invocation";
import { agentComponentInvocationSyncItemSchema } from "@repo/api/src/types/agent-component-invocation-schema";
import { parseClaudeTranscript } from "@repo/lib/harness/claude/parse-claude";
import { HarnessImportMode } from "@repo/lib/harness/types";
import { afterEach, beforeEach, describe, test } from "vitest";
import { toLocalInvocationReadRow } from "../src/main/dashboard/local-invocation-read.js";
import {
  readStoredInvocationRows,
  storedRowToSyncItem,
} from "../src/main/database/component-invocation-sync-item.js";
import { readSessionInvocationTree } from "../src/main/database/session-invocation-tree-read.js";
import { captureInvocationDefinitionEvidence } from "../src/main/packs/definition-content-collector.js";
import {
  attachDefinitionGitProvenance,
  clearDefinitionGitProvenanceCache,
} from "../src/main/packs/definition-git-provenance.js";
import { createRepoWithOrigin, runGitFixture } from "./helpers/git-fixture.js";
import { openDb } from "./helpers/invocation-sync-fixtures.js";

const SESSION_ID = "iss14299-roundtrip";
const SKILL_BODY = "---\nname: code-review\n---\nReview only real bugs.\n";
const SKILL_RELATIVE_PATH = ".claude/skills/code-review/SKILL.md";
const DEFINITION_MTIME = new Date("2026-08-23T08:00:00.000Z");
const INVOKED_AT = "2026-08-23T09:00:00.000Z";
const CAPTURED_AT = new Date("2026-08-23T09:00:05.000Z");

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

function transcriptLines(): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      uuid: "00000000-0000-4000-8000-0000000000b1",
      timestamp: INVOKED_AT,
      requestId: "req_skill",
      message: {
        id: "msg_skill",
        model: "claude-opus-4-8",
        content: [
          {
            type: "tool_use",
            id: "toolu_repo_skill",
            name: "Skill",
            input: { skill: "code-review" },
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    }),
  ];
}

async function committedSkillRepo(): Promise<{
  repoPath: string;
  fullName: string;
  skillPath: string;
  commit: string;
}> {
  const root = await makeTempDir("iss14299-roundtrip-");
  const { repoPath, fullName } = await createRepoWithOrigin(root, "agents");
  const skillPath = path.join(repoPath, SKILL_RELATIVE_PATH);
  await mkdir(path.dirname(skillPath), { recursive: true });
  await writeFile(skillPath, SKILL_BODY);
  await runGitFixture(["add", SKILL_RELATIVE_PATH], repoPath);
  await runGitFixture(["commit", "-m", "add skill"], repoPath);
  const { stdout } = await runGitFixture(["rev-parse", "HEAD"], repoPath);
  return { repoPath, fullName, skillPath, commit: stdout.trim() };
}

async function syncItemForLiveCapture(repoPath: string, skillPath: string) {
  await utimes(skillPath, DEFINITION_MTIME, DEFINITION_MTIME);
  const session = await parseClaudeTranscript(transcriptLines(), {
    sessionId: SESSION_ID,
  });
  if (!session) {
    throw new Error("fixture must parse into a session");
  }
  const captured = captureInvocationDefinitionEvidence(session, {
    importMode: HarnessImportMode.LiveWatcher,
    roots: { skillRoots: [path.join(repoPath, ".claude", "skills")] },
    now: () => CAPTURED_AT,
  });
  if (captured.length !== 1) {
    throw new Error("the focused read must capture the skill");
  }
  session.invocationDefinitionEvidence = await attachDefinitionGitProvenance(
    captured,
    { resolveGitPath: () => Promise.resolve("git") }
  );

  const dir = await makeTempDir("iss14299-db-");
  const db = await openDb(dir);
  try {
    await db.importer.importSession(session, "claude");
    const rows = await db.prisma.read((reader) =>
      readStoredInvocationRows(reader, SESSION_ID)
    );
    const skill = rows.find((row) => row.component_key === "code-review");
    if (!skill) {
      throw new Error("the skill invocation must be persisted");
    }
    const tree = await readSessionInvocationTree(db.prisma, {
      sessionId: SESSION_ID,
    });
    const local = tree?.rows
      .map((row) => toLocalInvocationReadRow(row, new Map()))
      .find((row) => row.componentKey === "code-review");
    if (!local) {
      throw new Error("the local read must return the skill invocation");
    }
    return { item: storedRowToSyncItem(skill), local };
  } finally {
    await db.close();
  }
}

describe("ISS-14299 committed definition provenance reaches the wire", () => {
  test("a clean committed skill syncs as repositoryCommit evidence", async () => {
    const { repoPath, fullName, skillPath, commit } =
      await committedSkillRepo();

    const { item, local } = await syncItemForLiveCapture(repoPath, skillPath);

    assert.equal(
      item.evidenceClass,
      AgentComponentInvocationEvidenceClass.RepositoryCommit
    );
    assert.equal(local.repositoryFullName, fullName);
    assert.equal(local.repositoryCommit, commit);
    assert.equal(item.repositoryFullName, fullName);
    assert.equal(item.repositoryCommit, commit);
    assert.equal(item.sourcePath, SKILL_RELATIVE_PATH);
    assert.equal(item.definitionContent, SKILL_BODY);
    const result = agentComponentInvocationSyncItemSchema.safeParse(item);
    assert.deepEqual(
      result.success ? [] : result.error.issues.map((issue) => issue.message),
      []
    );
  });

  test("a dirty skill keeps collector-snapshot evidence with no commit", async () => {
    const { repoPath, skillPath } = await committedSkillRepo();
    await writeFile(skillPath, `${SKILL_BODY}Uncommitted edit.\n`);

    const { item, local } = await syncItemForLiveCapture(repoPath, skillPath);

    assert.equal(
      item.evidenceClass,
      AgentComponentInvocationEvidenceClass.CollectorSnapshot
    );
    assert.equal(Object.hasOwn(local, "repositoryCommit"), false);
    assert.equal(Object.hasOwn(item, "repositoryCommit"), false);
    assert.equal(Object.hasOwn(item, "repositoryFullName"), false);
    assert.equal(item.sourcePath, skillPath);
  });
});
