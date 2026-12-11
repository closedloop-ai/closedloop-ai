import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createNormalizedSession,
  HarnessImportMode,
} from "@repo/lib/harness/types";
import { test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  captureInvocationDefinitionEvidence,
  collectDefinitionContent,
} from "../src/main/packs/definition-content-collector.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SLASH_FRONTMATTER = "---\nname: /build\n---\nShip it.\n";

const DEFINITION_MTIME = "2026-07-22T10:00:00.000Z";
const INVOKED_AT = "2026-07-22T10:00:01.000Z";
const CAPTURED_AT = "2026-07-22T10:00:02.000Z";

type CommandRow = { external_id: string; component_key: string };

function queryCommandRows(prisma: DesktopPrisma): Promise<CommandRow[]> {
  return prisma.write((client) =>
    client.$queryRawUnsafe<CommandRow[]>(
      `SELECT external_id, component_key FROM agent_components
       WHERE component_kind = 'command' ORDER BY external_id`
    )
  );
}

function seedClaudeCommand(body: string): { root: string; file: string } {
  const root = mkdtempSync(path.join(os.tmpdir(), "cmdkey-"));
  const commandDir = path.join(root, ".claude", "commands");
  mkdirSync(commandDir, { recursive: true });
  const file = path.join(commandDir, "build.md");
  writeFileSync(file, body);
  const stamped = new Date(DEFINITION_MTIME);
  utimesSync(file, stamped, stamped);
  return { root, file };
}

test("ISS-4795 directory scan: slash-bearing frontmatter keys the command once", async () => {
  const { root } = seedClaudeCommand(SLASH_FRONTMATTER);
  const { prisma, close } = await openTestPrisma();
  try {
    await collectDefinitionContent(prisma, {
      claudeRoots: [path.join(root, ".claude")],
    });

    const rows = await queryCommandRows(prisma);

    assert.equal(rows.length, 1, "one command, not one per spelling");
    assert.equal(rows[0]?.external_id, "/build");
    assert.equal(rows[0]?.component_key, "/build");
  } finally {
    await close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("ISS-4795 directory scan: both spellings of one command collapse to one row", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "cmdkey-both-"));
  const commandDir = path.join(root, ".claude", "commands");
  mkdirSync(commandDir, { recursive: true });
  writeFileSync(path.join(commandDir, "build.md"), SLASH_FRONTMATTER);
  const { prisma, close } = await openTestPrisma();
  try {
    await collectDefinitionContent(prisma, {
      claudeRoots: [path.join(root, ".claude")],
    });
    writeFileSync(
      path.join(commandDir, "build.md"),
      "---\nname: build\n---\nShip it.\n"
    );
    await collectDefinitionContent(prisma, {
      claudeRoots: [path.join(root, ".claude")],
    });

    const rows = await queryCommandRows(prisma);

    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.external_id, "/build");
  } finally {
    await close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("ISS-4795 focused read: slash-bearing frontmatter is not double-prefixed", () => {
  const { root, file } = seedClaudeCommand(SLASH_FRONTMATTER);
  try {
    const evidence = captureInvocationDefinitionEvidence(
      createNormalizedSession({
        sessionId: "slash-frontmatter-session",
        slashCommands: [{ name: "build", timestamp: INVOKED_AT }],
      }),
      {
        importMode: HarnessImportMode.LiveWatcher,
        roots: { claudeRoots: [path.join(root, ".claude")] },
        now: () => new Date(CAPTURED_AT),
      }
    );

    assert.equal(evidence.length, 1);
    assert.equal(evidence[0]?.sourcePath, file);
    assert.equal(evidence[0]?.normalizedName, "/build");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ISS-4795 the two producers agree on the key for the same definition", async () => {
  const { root } = seedClaudeCommand(SLASH_FRONTMATTER);
  const { prisma, close } = await openTestPrisma();
  try {
    await collectDefinitionContent(prisma, {
      claudeRoots: [path.join(root, ".claude")],
    });
    const [scanned] = await queryCommandRows(prisma);

    const evidence = captureInvocationDefinitionEvidence(
      createNormalizedSession({
        sessionId: "parity-session",
        slashCommands: [{ name: "build", timestamp: INVOKED_AT }],
      }),
      {
        importMode: HarnessImportMode.LiveWatcher,
        roots: { claudeRoots: [path.join(root, ".claude")] },
        now: () => new Date(CAPTURED_AT),
      }
    );

    assert.equal(scanned?.external_id, "/build");
    assert.equal(evidence.length, 1);
    assert.equal(scanned?.external_id, evidence[0]?.normalizedName);
  } finally {
    await close();
    rmSync(root, { recursive: true, force: true });
  }
});
