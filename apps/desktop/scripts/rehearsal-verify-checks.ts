import { z } from "zod";
import { ProjectionTarget } from "../src/main/database/derived-projection-revision.js";
import type { SessionIdentity } from "../src/main/database/session-owner-identity.js";

const projectionCountShape: Record<ProjectionTarget, z.ZodNumber> = {
  [ProjectionTarget.Sessions]: z.number(),
  [ProjectionTarget.Branches]: z.number(),
  [ProjectionTarget.Owner]: z.number(),
  [ProjectionTarget.Aggregate]: z.number(),
};

const rehearsalProjectionCountsSchema = z.object(projectionCountShape);

const PROJECTION_TARGETS: readonly ProjectionTarget[] =
  Object.values(ProjectionTarget);

const PROJECTION_ROW_LABEL: Record<ProjectionTarget, string> = {
  [ProjectionTarget.Sessions]: "component-invocation row(s)",
  [ProjectionTarget.Branches]: "branch-attribution link(s)",
  [ProjectionTarget.Owner]: "owner identity column(s)",
  [ProjectionTarget.Aggregate]: "session_analytics row(s)",
};

const rehearsalSessionStateSchema = z.object({
  id: z.string(),
  dataRevision: z.number(),
  projections: rehearsalProjectionCountsSchema,
  ownerIdentity: z.object({
    userId: z.string().nullable(),
    organizationId: z.string().nullable(),
  } satisfies Record<keyof SessionIdentity, z.ZodTypeAny>),
});

export const rehearsalManifestSchema = z.object({
  rehearsalManifestVersion: z.number(),
  sessions: z.array(rehearsalSessionStateSchema).min(1),
  missingSourceFixtureIds: z
    .array(z.string())
    .min(
      1,
      "manifest has no missingSourceFixtureIds — it predates ISS-5466 or Phase A stopped injecting the fixture; rebuild the store with the current rehearsal-build-store.ts"
    ),
});

export type RehearsalManifest = z.infer<typeof rehearsalManifestSchema>;

export type RehearsalSessionState = z.infer<typeof rehearsalSessionStateSchema>;

export type RehearsalRebuildOutcome = {
  errors: number;
  parseErrors: number;
  missingSource: number;
  unmatchedSource: number;
};

export function collectRehearsalViolations(options: {
  manifest: RehearsalManifest;
  postSessions: RehearsalSessionState[];
  outcome: RehearsalRebuildOutcome;
  currentRevision: number;
  importPendingSentinel: number;
}): string[] {
  const { manifest, postSessions, outcome, currentRevision } = options;
  const violations: string[] = [];
  if (outcome.errors > 0 || outcome.parseErrors > 0) {
    violations.push(
      `rebuild summary reports failures: errors=${outcome.errors} parseErrors=${outcome.parseErrors}`
    );
  }
  const expectedMissingSource = manifest.missingSourceFixtureIds.length;
  if (outcome.missingSource !== expectedMissingSource) {
    violations.push(
      `missing-source population is not the one Phase A staged: missingSource=${outcome.missingSource}, expected exactly ${expectedMissingSource} (the injected fixture(s); every golden-corpus session's source is present by construction)`
    );
  }
  if (outcome.unmatchedSource > 0) {
    violations.push(
      `rebuild could not match sources it must find in the frozen corpus: unmatchedSource=${outcome.unmatchedSource}`
    );
  }
  violations.push(
    ...manifestSanityViolations(manifest),
    ...storedRowBridgeViolations(manifest, postSessions)
  );
  if (postSessions.length === 0) {
    violations.push("post-rebuild store contains zero sessions");
  }
  violations.push(
    ...revisionViolations(
      postSessions,
      currentRevision,
      options.importPendingSentinel
    ),
    ...projectionLossViolations(manifest, postSessions),
    ...ownerReattributionViolations(manifest, postSessions)
  );
  return violations;
}

function manifestSanityViolations(manifest: RehearsalManifest): string[] {
  const violations: string[] = [];
  for (const target of PROJECTION_TARGETS) {
    if (manifest.sessions.some((s) => s.projections[target] > 0)) {
      continue;
    }
    violations.push(
      `manifest sanity: no pre-rebuild session has a ${PROJECTION_ROW_LABEL[target]} — the "${target}" projection-loss check would be vacuous`
    );
  }
  return violations;
}

function revisionViolations(
  postSessions: RehearsalSessionState[],
  currentRevision: number,
  importPendingSentinel: number
): string[] {
  const violations: string[] = [];
  const pending = postSessions.filter(
    (s) => s.dataRevision === importPendingSentinel
  );
  if (pending.length > 0) {
    violations.push(
      `${pending.length} session(s) left at DATA_REVISION_IMPORT_PENDING: ${idSample(pending)}`
    );
  }
  const stale = postSessions.filter(
    (s) =>
      s.dataRevision !== currentRevision &&
      s.dataRevision !== importPendingSentinel
  );
  if (stale.length > 0) {
    violations.push(
      `${stale.length} session(s) left at a stale data_revision (current ${currentRevision}): ${idSample(stale)}`
    );
  }
  return violations;
}

function projectionLossViolations(
  manifest: RehearsalManifest,
  postSessions: RehearsalSessionState[]
): string[] {
  const postById = new Map(postSessions.map((s) => [s.id, s]));
  const disappeared: RehearsalSessionState[] = [];
  const lostByTarget = new Map<ProjectionTarget, string[]>();
  for (const before of manifest.sessions) {
    const after = postById.get(before.id);
    if (!after) {
      disappeared.push(before);
      continue;
    }
    const lost = PROJECTION_TARGETS.filter(
      (target) => after.projections[target] < before.projections[target]
    );
    const intact = PROJECTION_TARGETS.filter((t) => !lost.includes(t));
    for (const target of lost) {
      const entries = lostByTarget.get(target) ?? [];
      entries.push(
        `${before.id} (${before.projections[target]}→${after.projections[target]}; intact for ${intact.join(", ")})`
      );
      lostByTarget.set(target, entries);
    }
  }
  const violations: string[] = [];
  if (disappeared.length > 0) {
    violations.push(
      `${disappeared.length} session(s) present before the rebuild are gone after it: ${idSample(disappeared)}`
    );
  }
  for (const target of PROJECTION_TARGETS) {
    const entries = lostByTarget.get(target);
    if (entries) {
      violations.push(
        `projection loss in view "${target}": ${entries.length} session(s) lost ${PROJECTION_ROW_LABEL[target]} in the rebuild: ${sample(entries)}`
      );
    }
  }
  return violations;
}

function storedRowBridgeViolations(
  manifest: RehearsalManifest,
  postSessions: RehearsalSessionState[]
): string[] {
  const preById = new Map(manifest.sessions.map((s) => [s.id, s]));
  const postById = new Map(postSessions.map((s) => [s.id, s]));
  const violations: string[] = [];
  for (const id of manifest.missingSourceFixtureIds) {
    const before = preById.get(id);
    if (!before) {
      violations.push(
        `missing-source fixture ${id} is absent from the manifest's own pre-state — Phase A did not snapshot what it injected`
      );
      continue;
    }
    const invocationsBefore = before.projections[ProjectionTarget.Sessions];
    if (invocationsBefore !== 0) {
      violations.push(
        `missing-source fixture ${id} already had ${invocationsBefore} component-invocation row(s) before the rebuild — the stored-row bridge check would be vacuous`
      );
    }
    const after = postById.get(id);
    if (!after) {
      violations.push(
        `missing-source fixture ${id} is gone after the rebuild — the stored-row bridge must preserve a session it cannot re-parse`
      );
      continue;
    }
    if (after.projections[ProjectionTarget.Sessions] === 0) {
      violations.push(
        `missing-source fixture ${id} gained no component-invocation rows: neither stored-row path (rebuildComponentInvocationsFromStoredRows, ensureStoredAgentComponentInvocations → storedEventCandidates → insertInvocationRows) ran or committed — the ISS-5098 shape`
      );
    }
  }
  return violations;
}

export type FixtureAgentReferences = {
  id: string;
  invocationsWithNullAgent: number;
  invocationsWithAgent: number;
};

export function agentReferenceViolations(
  refs: readonly FixtureAgentReferences[]
): string[] {
  const violations: string[] = [];
  for (const ref of refs) {
    if (ref.invocationsWithNullAgent === 0) {
      violations.push(
        `missing-source fixture ${ref.id} has no invocation row with a NULL agent_id — the unresolvable ${"`events.agent_id`"} was never dropped, so the ISS-5098 guard did not run on it`
      );
    }
    if (ref.invocationsWithAgent === 0) {
      violations.push(
        `missing-source fixture ${ref.id} has no invocation row carrying an agent_id — resolvable agent references are no longer copied from stored events, so the nulled-reference check above can no longer prove the ISS-5098 guard fired`
      );
    }
  }
  return violations;
}

const OWNER_IDENTITY_FIELDS: readonly (keyof SessionIdentity)[] = [
  "userId",
  "organizationId",
];

function ownerReattributionViolations(
  manifest: RehearsalManifest,
  postSessions: RehearsalSessionState[]
): string[] {
  const postById = new Map(postSessions.map((s) => [s.id, s]));
  const reattributed: string[] = [];
  for (const before of manifest.sessions) {
    const after = postById.get(before.id);
    if (!after) {
      continue;
    }
    for (const field of OWNER_IDENTITY_FIELDS) {
      const wasValue = before.ownerIdentity[field];
      const nowValue = after.ownerIdentity[field];
      if (wasValue !== null && nowValue !== null && wasValue !== nowValue) {
        reattributed.push(`${before.id} (${field}: ${wasValue}→${nowValue})`);
      }
    }
  }
  if (reattributed.length === 0) {
    return [];
  }
  return [
    `owner reattribution: ${reattributed.length} identity column(s) were rewritten to a DIFFERENT non-null value by the rebuild — the Owner projection survived the count check but points at someone else: ${sample(reattributed)}`,
  ];
}

const ID_SAMPLE_LIMIT = 10;

function idSample(sessions: RehearsalSessionState[]): string {
  return sample(sessions.map((s) => s.id));
}

function sample(entries: string[]): string {
  const shown = entries.slice(0, ID_SAMPLE_LIMIT).join(", ");
  return entries.length > ID_SAMPLE_LIMIT ? `${shown}, …` : shown;
}
