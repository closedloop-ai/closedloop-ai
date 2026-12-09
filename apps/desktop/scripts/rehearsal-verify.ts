import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { assertStoreIntegrity } from "../test/agent-db-test-utils.js";
import { runRehearsalBootChain } from "./rehearsal-boot-chain.js";
import {
  collectFixtureAgentReferences,
  collectSessionStates,
  openRehearsalDb,
  REHEARSAL_MANIFEST_FILE,
  stageCorpusIntoTemp,
} from "./rehearsal-build-store.js";
import {
  agentReferenceViolations,
  collectRehearsalViolations,
  rehearsalManifestSchema,
} from "./rehearsal-verify-checks.js";

async function main(): Promise<void> {
  const storeFlagIndex = process.argv.indexOf("--store");
  const storeDir =
    storeFlagIndex >= 0 ? process.argv[storeFlagIndex + 1] : undefined;
  if (!storeDir) {
    throw new Error("usage: tsx scripts/rehearsal-verify.ts --store <dir>");
  }
  const log = (message: string) => console.log(`[rehearsal-verify] ${message}`);
  const startedAt = Date.now();

  const manifest = rehearsalManifestSchema.parse(
    JSON.parse(
      await readFile(path.join(storeDir, REHEARSAL_MANIFEST_FILE), "utf8")
    )
  );
  log(`manifest: ${manifest.sessions.length} pre-rebuild sessions`);

  const stagingDir = stageCorpusIntoTemp();
  const db = await openRehearsalDb(storeDir);
  try {
    const boot = await runRehearsalBootChain({ db, stagingDir, log });
    const summary = boot.outcome;
    log(
      `rebuild summary: stale=${summary.staleTotal} rebuilt=${summary.rebuilt} ` +
        `deleted=${summary.deleted} missingSource=${summary.missingSource} ` +
        `parseErrors=${summary.parseErrors} errors=${summary.errors}`
    );

    await db.whenBootMaintenanceSettled();
    await db.writeQueue.drain();

    const postSessions = await collectSessionStates(db);
    const violations = [
      ...boot.violations,
      ...collectRehearsalViolations({
        manifest,
        postSessions,
        outcome: summary,
        currentRevision: effectiveDataRevision(),
        importPendingSentinel: DATA_REVISION_IMPORT_PENDING,
      }),
      ...agentReferenceViolations(
        await collectFixtureAgentReferences(
          db,
          manifest.missingSourceFixtureIds
        )
      ),
    ];
    try {
      await assertStoreIntegrity(db);
    } catch (integrityError) {
      violations.push(String(integrityError));
    }
    if (violations.length > 0) {
      throw new Error(
        `DATA_REVISION rebuild rehearsal FAILED:\n - ${violations.join("\n - ")}`
      );
    }
    log(
      `rehearsal PASSED (${Math.round((Date.now() - startedAt) / 1000)}s): ` +
        `${postSessions.length} sessions clean at revision ${effectiveDataRevision()}`
    );
  } finally {
    await db.close();
    await rm(stagingDir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[rehearsal-verify] ${error}`);
    process.exitCode = 1;
  });
}
