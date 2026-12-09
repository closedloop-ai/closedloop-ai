import { readFileSync } from "node:fs";
import path from "node:path";
import {
  DATA_SYNC_LEVELS,
  DataSyncLevel,
} from "@repo/api/src/types/data-sync-level";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { DATA_SYNC_LEVEL_COPY } from "@repo/app/shared/lib/data-sync-copy";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import { sanitizeSessionForSync } from "../../../../main/agent-sync/agent-session-sync-payload";
import { DESKTOP_AGENT_STATUS } from "../../../../main/database/db-constants";
import {
  dataSyncLevelToBooleans,
  dataSyncLevelToMetadataContentPolicy,
} from "../../../../shared/data-sync-level";
import {
  SYNC_LANE_IDS,
  SyncLaneId,
} from "../../../../shared/sync-burndown-contract";
import {
  buildEgressProbeSession,
  EGRESS_PROBE_SENTINELS,
} from "./data-sync-egress-probe";
import {
  observeAgentComponentInvocationSyncBatchKeys,
  observeAgentSessionSyncBatchKeys,
  observeDesktopAgentComponentsPayloadKeys,
} from "./sync-egress-envelope-capture";

const SYNCED_CONTENT_LABEL_RE =
  /tool inputs|file contents|prompts|completions|transcript/i;
const METADATA_ONLY_CAVEAT_RE = /metadata only/i;

describe("data-sync copy honesty about egress", () => {
  it("has copy for every level and no orphan keys", () => {
    for (const level of DATA_SYNC_LEVELS) {
      expect(DATA_SYNC_LEVEL_COPY[level]).toBeDefined();
    }
    expect(Object.keys(DATA_SYNC_LEVEL_COPY).toSorted()).toEqual(
      [...DATA_SYNC_LEVELS].toSorted()
    );
  });

  it("never advertises synced session content while the transcript lane is off", () => {
    for (const level of DATA_SYNC_LEVELS) {
      const booleans = dataSyncLevelToBooleans(level);
      const hasSyncedContentLine = DATA_SYNC_LEVEL_COPY[level].dataLines.some(
        (line) =>
          line.kind === "sync" && SYNCED_CONTENT_LABEL_RE.test(line.label)
      );
      if (!booleans.transcriptSyncEnabled) {
        expect(
          hasSyncedContentLine,
          `${level} must not advertise synced session content while transcriptSyncEnabled is false`
        ).toBe(false);
      }
    }
  });

  it("marks every line synced only when the level actually syncs (Off = all local)", () => {
    const offLines = DATA_SYNC_LEVEL_COPY[DataSyncLevel.Off].dataLines;
    expect(offLines.every((line) => line.kind === "local")).toBe(true);

    const fullLines = DATA_SYNC_LEVEL_COPY[DataSyncLevel.Full].dataLines;
    expect(fullLines.every((line) => line.kind === "sync")).toBe(true);
  });

  it("metadata syncs session-shape + tool-call activity but keeps content local", () => {
    const metadata = DATA_SYNC_LEVEL_COPY[DataSyncLevel.Metadata].dataLines;
    const synced = metadata
      .filter((line) => line.kind === "sync")
      .map((line) => line.label);
    const local = metadata
      .filter((line) => line.kind === "local")
      .map((line) => line.label);
    expect(synced).toEqual([
      "Session shape, timing & cost",
      "Tool-call activity (names & counts)",
    ]);
    expect(local).toEqual([
      "Tool inputs & file contents",
      "Prompts & completions",
    ]);
  });

  it("Redacted advertises metadata-only egress today and flags redaction as forthcoming", () => {
    const redacted = DATA_SYNC_LEVEL_COPY[DataSyncLevel.Redacted];
    const syncedLabels = redacted.dataLines
      .filter((line) => line.kind === "sync")
      .map((line) => line.label);
    expect(syncedLabels).toEqual([
      "Session shape, timing & cost",
      "Tool-call activity (names & counts)",
    ]);
    expect(
      redacted.caveat && METADATA_ONLY_CAVEAT_RE.test(redacted.caveat)
    ).toBeTruthy();
  });

  it("plants every content class in the probe session before the producer runs", () => {
    const planted = JSON.stringify(buildEgressProbeSession());
    for (const [label, sentinels] of Object.entries(EGRESS_PROBE_SENTINELS)) {
      for (const sentinel of sentinels) {
        expect(
          planted.includes(sentinel),
          `probe session never planted "${sentinel}" for the "${label}" line, so its egress is untestable`
        ).toBe(true);
      }
    }
  });

  it("builds the probe from vocabularies the hydrator can actually emit", () => {
    const probe = buildEgressProbeSession();
    expect(
      Object.values(SESSION_STATUS),
      `probe session status "${probe.status}" is not a SESSION_STATUS lifecycle value`
    ).toContain(probe.status);
    for (const agent of probe.agents) {
      expect(
        Object.values(DESKTOP_AGENT_STATUS),
        `probe agent "${agent.externalAgentId}" carries status "${agent.status}", which the agents table cannot hold — the agent axis is DESKTOP_AGENT_STATUS, not the session lifecycle set`
      ).toContain(agent.status);
    }
  });

  it("has a probe for every content class the copy names, and no orphans", () => {
    const copyLabels = new Set(
      DATA_SYNC_LEVELS.flatMap((level) =>
        DATA_SYNC_LEVEL_COPY[level].dataLines.map((line) => line.label)
      )
    );
    expect(Object.keys(EGRESS_PROBE_SENTINELS).toSorted()).toEqual(
      [...copyLabels].toSorted()
    );
  });

  it("detects real egress — the producer does ship the classes the copy calls synced", () => {
    const surviving = classesSurvivingSyncProducer(DataSyncLevel.Metadata);
    expect(surviving.has("Session shape, timing & cost")).toBe(true);
    expect(surviving.has("Tool-call activity (names & counts)")).toBe(true);
    expect(surviving.has("Tool inputs & file contents")).toBe(false);
  });

  it("keeps tool inputs and prompts out of the synced event row", () => {
    const [event] = sanitizeSessionForSync(
      buildEgressProbeSession(),
      dataSyncLevelToMetadataContentPolicy(DataSyncLevel.Full)
    ).events;
    expect(Object.hasOwn(event, "data")).toBe(false);
    expect(Object.hasOwn(event, "summary")).toBe(false);
  });

  it("derives every per-level synced line from the real sync producer", () => {
    for (const level of DATA_SYNC_LEVELS) {
      const egressed = derivedEgressedClasses(level);
      for (const line of DATA_SYNC_LEVEL_COPY[level].dataLines) {
        if (egressed.has(line.label)) {
          expect(
            line.kind,
            `"${line.label}" at level "${level}" is copy-marked "local" but the sync producer ships it`
          ).toBe("sync");
          continue;
        }
        if (PARTIALLY_OBSERVED_CLASSES.has(line.label)) {
          // sentinel survived" does not license asserting "local" — that would
          continue;
        }
        expect(
          line.kind,
          `"${line.label}" at level "${level}" is copy-marked "sync" but the sync producer does not ship it`
        ).toBe("local");
      }
    }
  });

  it("classifies every sync lane, and audits the ones that carry an envelope", () => {
    expect(Object.keys(SYNC_LANE_EGRESS).toSorted()).toEqual(
      [...SYNC_LANE_IDS].toSorted()
    );
    expect(
      JSON_ENVELOPE_LANES.length,
      "no lane declares a JSON envelope — the ledger is empty and the per-envelope test below audits nothing"
    ).toBeGreaterThan(0);
  });

  it.each(JSON_ENVELOPE_LANES)(
    "accounts for every field on the serialized $typeName envelope",
    async ({ typeName, modulePath, declaredFields, accounting, observe }) => {
      const declared =
        declaredFields?.() ?? declaredEnvelopeFields(modulePath, typeName);
      expect(
        declared.length,
        `found no members on ${typeName} — the AST read is broken, not the contract`
      ).toBeGreaterThan(0);
      const observed = await observe();
      expect(
        observed.length,
        `the production client serialized no ${typeName} fields — the capture is broken, so the observed half proves nothing`
      ).toBeGreaterThan(0);

      const onTheWire = [...new Set([...declared, ...observed])];
      const unaccounted = onTheWire.filter((field) => !(field in accounting));
      expect(
        unaccounted,
        `these fields leave the device on every ${typeName} batch and nothing says what the consent card owes them: ${unaccounted.join(", ")}`
      ).toEqual([]);
      const orphans = Object.keys(accounting).filter(
        (field) => !onTheWire.includes(field)
      );
      expect(
        orphans,
        `accounted-for fields that are neither declared on nor serialized by ${typeName}: ${orphans.join(", ")}`
      ).toEqual([]);
    }
  );

  it("still leaks on every known-unreconciled channel (ISS-7775)", () => {
    expect(KNOWN_UNRECONCILED_EGRESS.length).toBeGreaterThan(0);
    const onTheWire = JSON.stringify(
      sanitizeSessionForSync(
        buildEgressProbeSession(),
        dataSyncLevelToMetadataContentPolicy(DataSyncLevel.Metadata)
      )
    );
    for (const { sentinel, channel } of KNOWN_UNRECONCILED_EGRESS) {
      expect(
        onTheWire.includes(sentinel),
        `${channel} no longer leaks — delete its KNOWN_UNRECONCILED_EGRESS entry and re-check the copy line`
      ).toBe(true);
    }
  });
});

const PARTIALLY_OBSERVED_CLASSES: ReadonlySet<string> = new Set([
  "Tool inputs & file contents",
]);

const KNOWN_UNRECONCILED_EGRESS: readonly {
  sentinel: string;
  channel: string;
}[] = [
  {
    sentinel: "clsentinel-delegation-prompt",
    channel: "agents[].name (delegation-prompt prefix, ISS-7554)",
  },
  {
    sentinel: "clsentinel-session-name",
    channel: "session.name (harness AI title, FEA-3578)",
  },
];
function classesSurvivingSyncProducer(
  level: DataSyncLevel
): ReadonlySet<string> {
  const onTheWire = JSON.stringify(
    sanitizeSessionForSync(
      buildEgressProbeSession(),
      dataSyncLevelToMetadataContentPolicy(level)
    )
  );
  const excused = new Set(
    KNOWN_UNRECONCILED_EGRESS.map((entry) => entry.sentinel)
  );
  return new Set(
    Object.entries(EGRESS_PROBE_SENTINELS)
      .filter(([, sentinels]) =>
        sentinels.some(
          (sentinel) => !excused.has(sentinel) && onTheWire.includes(sentinel)
        )
      )
      .map(([label]) => label)
  );
}

const NO_CONSENT_LINE_OWED =
  "transport bookkeeping — carries no session content";

type LaneEgressAccounting =
  | {
      kind: "json-envelope";
      typeName: string;
      modulePath: string;
      declaredFields?: () => readonly string[];
      observe: () => Promise<string[]>;
      accounting: Record<string, string>;
    }
  | { kind: "no-declared-envelope"; why: string };

const SYNC_LANE_EGRESS: Record<SyncLaneId, LaneEgressAccounting> = {
  [SyncLaneId.SessionMetadata]: {
    kind: "json-envelope",
    typeName: "AgentSessionSyncBatch",
    modulePath: "../../../../main/agent-sync/agent-session-sync-contract.ts",
    observe: () => observeAgentSessionSyncBatchKeys(buildEgressProbeSession()),
    accounting: {
      schemaVersion: NO_CONSENT_LINE_OWED,
      batchId: NO_CONSENT_LINE_OWED,
      syncMode: NO_CONSENT_LINE_OWED,
      sessionCount: NO_CONSENT_LINE_OWED,
      encoding: NO_CONSENT_LINE_OWED,
      wantsAcceptedSessionIds: NO_CONSENT_LINE_OWED,
      dataSyncLevel:
        "the machine's own data-sync level when the batch was built — no session content, but the user's privacy CHOICE itself, which no consent line covers today; ISS-7848",
      sessions:
        "the session payload itself — its content classes are pinned by the probe above",
    },
  },
  [SyncLaneId.InvocationParts]: {
    kind: "json-envelope",
    typeName: "AgentComponentInvocationSyncBatch",
    modulePath:
      "../../../../../../../packages/api/src/types/agent-component-invocation.ts",
    observe: observeAgentComponentInvocationSyncBatchKeys,
    accounting: {
      protocolVersion: NO_CONSENT_LINE_OWED,
      parts:
        "invocation attribution rows, incl. `definitionContent` = definition FILE TEXT and `sourcePath` — no consent line covers either today; ISS-7777",
    },
  },
  [SyncLaneId.ComponentInventory]: {
    kind: "json-envelope",
    typeName: "DesktopAgentComponentsPayload",
    modulePath: "../../../../main/agent-sync/agent-session-sync-source.ts",
    observe: observeDesktopAgentComponentsPayloadKeys,
    accounting: {
      schemaVersion: NO_CONSENT_LINE_OWED,
      batchId: NO_CONSENT_LINE_OWED,
      syncMode: NO_CONSENT_LINE_OWED,
      componentCount: NO_CONSENT_LINE_OWED,
      components:
        "component inventory, incl. `content` = definition FILE TEXT — no consent line covers it today, and since #7707 no consent GATE holds it either: this lane is unconditional for an authenticated target; ISS-7777",
    },
  },
  [SyncLaneId.TranscriptArchive]: {
    kind: "no-declared-envelope",
    why: "uploads raw transcript FILE BYTES (`main/transcript-sync/`), not a typed JSON envelope — there is no field set to enumerate even in principle. Its content is modelled by pin 1 instead: the Full tier is derived as 'every class'.",
  },
};

const JSON_ENVELOPE_LANES = SYNC_LANE_IDS.map((lane) => ({
  lane,
  entry: SYNC_LANE_EGRESS[lane],
}))
  .filter(
    (
      row
    ): row is {
      lane: SyncLaneId;
      entry: Extract<LaneEgressAccounting, { kind: "json-envelope" }>;
    } => row.entry.kind === "json-envelope"
  )
  .map(({ lane, entry }) => ({ lane, ...entry }));

function declaredEnvelopeFields(
  modulePath: string,
  typeName: string
): string[] {
  const absolutePath = path.resolve(import.meta.dirname, modulePath);
  const source = ts.createSourceFile(
    absolutePath,
    readFileSync(absolutePath, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const fields: string[] = [];
  for (const statement of source.statements) {
    if (
      !ts.isTypeAliasDeclaration(statement) ||
      statement.name.text !== typeName ||
      !ts.isTypeLiteralNode(statement.type)
    ) {
      continue;
    }
    for (const member of statement.type.members) {
      if (ts.isPropertySignature(member) && ts.isIdentifier(member.name)) {
        fields.push(member.name.text);
      }
    }
  }
  return fields;
}

function derivedEgressedClasses(level: DataSyncLevel): ReadonlySet<string> {
  const booleans = dataSyncLevelToBooleans(level);
  if (!booleans.cloudConnectionEnabled) {
    return new Set();
  }
  if (booleans.transcriptSyncEnabled) {
    return new Set(Object.keys(EGRESS_PROBE_SENTINELS));
  }
  return classesSurvivingSyncProducer(level);
}
