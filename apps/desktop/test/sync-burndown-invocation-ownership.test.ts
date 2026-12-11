import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  PENDING_TEMPLATE_PROBE_LIMIT,
  type SyncBurndownQuery,
} from "../src/main/database/sync-burndown-store.js";
import {
  burndownQuery,
  SAMPLE_NOW,
  seedOwedTemplateSession,
} from "./support/sync-burndown-fixtures.js";

const SIGNED_IN = { userId: "user-signed-in", organizationId: "org-signed-in" };
const OTHER_ENVIRONMENT = { userId: "user-other", organizationId: "org-other" };
const OWN_SESSIONS = 2;
const FOREIGN_SESSIONS_PAST_LIMIT = PENDING_TEMPLATE_PROBE_LIMIT + 5;
const FOREIGN_SESSIONS_WITHIN_LIMIT = 3;
const UNSTAMPED_SESSIONS = 1;

async function sampleTemplateSessions(
  query: SyncBurndownQuery,
  foreignSessions: number
): Promise<number> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "burndown-ownership-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => SAMPLE_NOW,
    });
    try {
      for (let index = 0; index < OWN_SESSIONS; index += 1) {
        await seedOwedTemplateSession(db, `own-${index}`, SIGNED_IN);
      }
      for (let index = 0; index < foreignSessions; index += 1) {
        await seedOwedTemplateSession(
          db,
          `foreign-${index}`,
          OTHER_ENVIRONMENT
        );
      }
      for (let index = 0; index < UNSTAMPED_SESSIONS; index += 1) {
        await seedOwedTemplateSession(db, `unstamped-${index}`);
      }
      const readSyncBurndown = db.syncSource.readSyncBurndown;
      if (!readSyncBurndown) {
        throw new Error("the sync source exposes no burn-down read");
      }
      const sample = await readSyncBurndown(query);
      return sample.invocationOutbox.pendingTemplateSessions;
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("burn-down invocation remainder vs another identity's templates (ISS-7096)", () => {
  for (const [label, invocationSourceKey] of [
    ["paired", burndownQuery().invocationSourceKey],
    ["never promoted", null],
  ] as const) {
    it(`counts only this identity's template sessions (${label})`, async () => {
      const owed = await sampleTemplateSessions(
        {
          ...burndownQuery(),
          invocationSourceKey,
          identity: SIGNED_IN,
        },
        FOREIGN_SESSIONS_PAST_LIMIT
      );

      assert.equal(owed, OWN_SESSIONS + UNSTAMPED_SESSIONS);
    });

    it(`filters nothing when the identity is unknown (${label})`, async () => {
      const owed = await sampleTemplateSessions(
        {
          ...burndownQuery(),
          invocationSourceKey,
          identity: null,
        },
        FOREIGN_SESSIONS_WITHIN_LIMIT
      );

      assert.equal(
        owed,
        OWN_SESSIONS + FOREIGN_SESSIONS_WITHIN_LIMIT + UNSTAMPED_SESSIONS
      );
    });
  }
});
