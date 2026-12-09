import assert from "node:assert/strict";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import {
  MAX_SYNCED_COMPONENT_USAGE,
  type SyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import { describe, test } from "vitest";
import { gzipSyncPayloadSizer } from "../src/main/agent-sync/agent-session-sync-compression.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  type PreparedAgentSessionPayload,
  prepareAgentSessionPayload,
} from "../src/main/agent-sync/agent-session-sync-payload.js";

const ROOMY_MAX_BYTES = 8 * 1024 * 1024;

const COMMAND_KIND = AgentComponentKind.Command;
const SKILL_KIND = AgentComponentKind.Skill;

// count, and a session past the old 100-part ceiling needs no

const BUDGET_FILLING_CHUNK_BYTES = 140_000;
const BUDGET_FILLING_EVENT_BYTES = 70_000;

function buildBudgetFillingEvents(
  count: number,
  eventBytes: number = BUDGET_FILLING_EVENT_BYTES
): SyncedAgentSession["events"] {
  return Array.from({ length: count }, (_, index) => ({
    externalEventId: `evt-${index}-${"p".repeat(eventBytes)}`,
    agentExternalId: null,
    eventType: "tool_use",
    toolName: "Read",
    createdAt: "2026-06-10T10:00:00.000Z",
  }));
}

function buildSession(
  components: SyncedComponentUsage[] | undefined
): SyncedAgentSession {
  return {
    externalSessionId: "sess-component-usage",
    name: "Component usage session",
    status: "active",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...(components ? { components } : {}),
  };
}

function buildUsage(
  componentKey: string,
  gitBranch: string | null = null
): SyncedComponentUsage {
  return {
    componentKind: "tool",
    componentKey,
    externalComponentId: null,
    harness: "claude",
    invocations: 1,
    errorCount: 0,
    firstInvokedAt: "2026-06-10T10:00:00.000Z",
    lastInvokedAt: "2026-06-10T10:30:00.000Z",
    gitBranch,
    componentVersionHash: null,
  };
}

function buildSingleBranchGroups(count: number): SyncedComponentUsage[] {
  return Array.from({ length: count }, (_, i) =>
    buildUsage(`tool-${String(i).padStart(4, "0")}`)
  );
}

function buildMultiBranchGroups(
  groupCount: number,
  branchesPerGroup: number
): SyncedComponentUsage[] {
  const components: SyncedComponentUsage[] = [];
  for (let group = 0; group < groupCount; group++) {
    for (let branch = 0; branch < branchesPerGroup; branch++) {
      components.push(
        buildUsage(
          `tool-${String(group).padStart(4, "0")}`,
          `feat/branch-${branch}`
        )
      );
    }
  }
  return components;
}

function usageRowKey(usage: SyncedComponentUsage): string {
  return `${usage.componentKind}|${usage.componentKey}|${usage.gitBranch ?? ""}`;
}

function usageGroupKey(usage: SyncedComponentUsage): string {
  return `${usage.componentKind}|${usage.componentKey}`;
}

function allChunks(
  prepared: PreparedAgentSessionPayload
): SyncedAgentSession[] {
  if (prepared.kind !== "chunked") {
    throw new Error(
      `an over-cap component-usage set must be paginated, not shipped or truncated whole — got "${prepared.kind}"`
    );
  }
  return [prepared.firstChunk, ...prepared.remainingChunks];
}

function collectUsage(chunks: SyncedAgentSession[]): SyncedComponentUsage[] {
  return chunks.flatMap((chunk) => chunk.components ?? []);
}

describe("ISS-6884: component usage is paginated, never truncated", () => {
  test("ships every group of an over-cap set across parts, each row exactly once", () => {
    const components = buildSingleBranchGroups(
      MAX_SYNCED_COMPONENT_USAGE + 100
    );
    const prepared = prepareAgentSessionPayload(
      buildSession(components),
      ROOMY_MAX_BYTES
    );

    const chunks = allChunks(prepared);
    assert.ok(
      chunks.length > 1,
      "an over-cap set needs more than one part to carry it"
    );

    const delivered = collectUsage(chunks);
    const deliveredKeys = delivered.map(usageRowKey);
    assert.equal(
      deliveredKeys.length,
      components.length,
      "every local usage row is delivered — no row dropped for transport"
    );
    assert.equal(
      new Set(deliveredKeys).size,
      components.length,
      "and no row is delivered twice"
    );
    assert.deepEqual(
      [...deliveredKeys].sort(),
      components.map(usageRowKey).sort(),
      "the delivered set is exactly the local set"
    );
  });

  test("keeps every part within the per-payload wire cap, counting ROWS not groups", () => {
    const groupCount = 400;
    const branchesPerGroup = 3;
    const components = buildMultiBranchGroups(groupCount, branchesPerGroup);
    assert.ok(
      groupCount <= MAX_SYNCED_COMPONENT_USAGE &&
        components.length > MAX_SYNCED_COMPONENT_USAGE,
      "fixture must sit under the cap in groups and over it in rows, or it cannot tell the two budgets apart"
    );

    const chunks = allChunks(
      prepareAgentSessionPayload(buildSession(components), ROOMY_MAX_BYTES)
    );

    for (const chunk of chunks) {
      assert.ok(
        (chunk.components?.length ?? 0) <= MAX_SYNCED_COMPONENT_USAGE,
        "a part declaring more usage rows than the cap is rejected by the cloud schema, failing the WHOLE batch"
      );
    }
    assert.equal(
      collectUsage(chunks).length,
      components.length,
      "and the parts still carry every row"
    );
  });

  test("never splits a componentKind/componentKey group across two parts", () => {
    const groupCount = 170;
    const branchesPerGroup = 3;
    const components = buildMultiBranchGroups(groupCount, branchesPerGroup);
    assert.ok(
      components.length > MAX_SYNCED_COMPONENT_USAGE,
      "fixture must cross the cap or it proves nothing"
    );

    const chunks = allChunks(
      prepareAgentSessionPayload(buildSession(components), ROOMY_MAX_BYTES)
    );

    const partIndexByGroup = new Map<string, number>();
    const branchesByGroup = new Map<string, number>();
    chunks.forEach((chunk, index) => {
      for (const usage of chunk.components ?? []) {
        const group = usageGroupKey(usage);
        const seenIn = partIndexByGroup.get(group);
        assert.ok(
          seenIn === undefined || seenIn === index,
          `group ${group} appears in parts ${seenIn} and ${index}; the cloud prune would delete the earlier part's branches`
        );
        partIndexByGroup.set(group, index);
        branchesByGroup.set(group, (branchesByGroup.get(group) ?? 0) + 1);
      }
    });

    assert.equal(
      partIndexByGroup.size,
      groupCount,
      "every group reaches the cloud"
    );
    for (const [group, branches] of branchesByGroup) {
      assert.equal(
        branches,
        branchesPerGroup,
        `group ${group} must ship its full branch set — a partial group prunes the missing branches cloud-side`
      );
    }
  });

  test("keeps a command/skill fold family in one part, because the cloud re-keys it", () => {
    const foldFamilies = {
      clear: [
        { ...buildUsage("//clear", "feat/one"), componentKind: COMMAND_KIND },
        { ...buildUsage("/clear", "feat/one"), componentKind: COMMAND_KIND },
      ],
      review: [
        { ...buildUsage("/review", "feat/one"), componentKind: COMMAND_KIND },
        { ...buildUsage("/review", "feat/two"), componentKind: COMMAND_KIND },
        { ...buildUsage("review", "feat/one"), componentKind: SKILL_KIND },
      ],
    };

    const filler = buildSingleBranchGroups(MAX_SYNCED_COMPONENT_USAGE * 2);
    const components = [
      foldFamilies.review[0],
      foldFamilies.review[1],
      ...filler.slice(0, MAX_SYNCED_COMPONENT_USAGE),
      foldFamilies.review[2],
      foldFamilies.clear[0],
      ...filler.slice(MAX_SYNCED_COMPONENT_USAGE),
      foldFamilies.clear[1],
    ];

    const chunks = allChunks(
      prepareAgentSessionPayload(buildSession(components), ROOMY_MAX_BYTES)
    );
    assert.ok(chunks.length > 1, "the fixture must actually paginate");

    for (const [family, rows] of Object.entries(foldFamilies)) {
      const wanted = new Set(rows.map(usageRowKey));
      const parts = new Set<number>();
      chunks.forEach((chunk, index) => {
        for (const usage of chunk.components ?? []) {
          if (wanted.has(usageRowKey(usage))) {
            parts.add(index);
          }
        }
      });
      assert.equal(
        parts.size,
        1,
        `the ${family} fold family must ride ONE part — the receiver's payload-local merges cannot see across parts`
      );
    }
    assert.equal(
      collectUsage(chunks).length,
      components.length,
      "and grouping by the receiver's identity costs no rows"
    );
  });

  // ISS-14597: a session stopped at 100 parts, so events that filled them left
  // usage behind.
  test("ships every usage row when events alone fill 100 parts", () => {
    const components = [
      ...buildMultiBranchGroups(1, 4),
      ...Array.from({ length: MAX_SYNCED_COMPONENT_USAGE - 3 }, (_, i) =>
        buildUsage("tool-wide", `feat/wide-${i}`)
      ),
    ];
    assert.ok(
      components.length > MAX_SYNCED_COMPONENT_USAGE,
      "fixture must cross the cap or it proves nothing"
    );

    const chunks = allChunks(
      prepareAgentSessionPayload(
        {
          ...buildSession(components),
          events: buildBudgetFillingEvents(100),
        },
        BUDGET_FILLING_CHUNK_BYTES
      )
    );

    assert.ok(chunks.length > 100);
    assert.equal(collectUsage(chunks).length, components.length);
  });

  test("omits components entirely when the starved fallback can carry no group", () => {
    // Every group is too wide for one payload, so the bounded fallback has
    // nothing to put on the base. It must OMIT the key: an absent `components` is the cloud's documented no-op,

    const components = Array.from(
      { length: MAX_SYNCED_COMPONENT_USAGE + 1 },
      (_, i) => buildUsage("tool-only", `feat/wide-${i}`)
    );
    const chunks = allChunks(
      prepareAgentSessionPayload(
        {
          ...buildSession(components),
          events: buildBudgetFillingEvents(99),
        },
        BUDGET_FILLING_CHUNK_BYTES
      )
    );

    assert.ok(chunks.length > 1, "the session itself still ships across parts");
    for (const chunk of chunks) {
      assert.equal(
        chunk.components,
        undefined,
        "an unsendable set omits the key rather than shipping an empty array"
      );
    }
  });

  test("a genuine command beside a same-named skill still delivers its group", () => {
    const branchRows = 300;
    const components = [
      ...Array.from({ length: branchRows }, (_, i) => ({
        ...buildUsage("/deploy", `feat/cmd-${i}`),
        componentKind: COMMAND_KIND,
      })),
      ...Array.from({ length: branchRows }, (_, i) => ({
        ...buildUsage("deploy", `feat/skill-${i}`),
        componentKind: SKILL_KIND,
      })),
    ];
    assert.ok(
      branchRows <= MAX_SYNCED_COMPONENT_USAGE &&
        components.length > MAX_SYNCED_COMPONENT_USAGE,
      "each group must fit a part alone while the fused unit does not, or the fixture proves nothing"
    );

    const delivered = collectUsage(
      allChunks(
        prepareAgentSessionPayload(buildSession(components), ROOMY_MAX_BYTES)
      )
    );

    assert.equal(
      delivered.length,
      branchRows,
      "the unsendable fold unit must not take both groups down with it — one whole group still ships, exactly as the population cap delivered"
    );
    assert.equal(
      new Set(delivered.map(usageGroupKey)).size,
      1,
      "and it ships as ONE whole group, never a partial one the cloud prune would trim"
    );
    for (const usage of delivered) {
      assert.equal(
        usage.componentKey,
        delivered[0].componentKey,
        "every delivered row belongs to that single group"
      );
    }
  });

  test("a byte-oversized group never starves the groups ordered after it", () => {
    const perChunkBytes = 120_000;
    const fatKey = `tool-fat-${"k".repeat(2000)}`;
    const components = [
      ...Array.from({ length: 60 }, (_, i) =>
        buildUsage(fatKey, `feat/fat-${i}`)
      ),
      ...buildSingleBranchGroups(MAX_SYNCED_COMPONENT_USAGE + 20),
    ];
    assert.ok(
      Buffer.byteLength(
        JSON.stringify(components.filter((row) => row.componentKey === fatKey))
      ) > perChunkBytes,
      "the fat group must exceed one chunk on its own, or it proves nothing"
    );

    const delivered = collectUsage(
      allChunks(
        prepareAgentSessionPayload(buildSession(components), perChunkBytes)
      )
    );
    const deliveredKeys = new Set(delivered.map((row) => row.componentKey));
    assert.ok(
      !deliveredKeys.has(fatKey),
      "the byte-oversized group cannot be sent, whole or partial"
    );
    assert.equal(
      deliveredKeys.size,
      MAX_SYNCED_COMPONENT_USAGE + 20,
      "every other group still ships — the oversized one does not end the scan"
    );
  });

  test("honors the row cap on the gzip sizing path too", () => {
    const groupCount = 400;
    const branchesPerGroup = 3;
    const components = buildMultiBranchGroups(groupCount, branchesPerGroup);
    assert.ok(
      groupCount <= MAX_SYNCED_COMPONENT_USAGE &&
        components.length > MAX_SYNCED_COMPONENT_USAGE,
      "fixture must sit under the cap in groups and over it in rows"
    );

    const chunks = allChunks(
      prepareAgentSessionPayload(
        buildSession(components),
        ROOMY_MAX_BYTES,
        gzipSyncPayloadSizer
      )
    );

    for (const chunk of chunks) {
      assert.ok(
        (chunk.components?.length ?? 0) <= MAX_SYNCED_COMPONENT_USAGE,
        "a gzip part must respect the row cap the cloud schema enforces"
      );
    }
    assert.equal(
      collectUsage(chunks).length,
      components.length,
      "and the gzip parts still carry every row"
    );
  });

  test("ships an at-cap set whole in one payload, unpaginated", () => {
    const components = buildSingleBranchGroups(MAX_SYNCED_COMPONENT_USAGE);
    const prepared = prepareAgentSessionPayload(
      buildSession(components),
      ROOMY_MAX_BYTES
    );

    assert.equal(
      prepared.kind,
      "session",
      "a set that fits one payload must not be split — the cap is exclusive, not inclusive"
    );
    if (prepared.kind !== "session") {
      throw new Error("unreachable");
    }
    assert.equal(
      prepared.session.components?.length,
      MAX_SYNCED_COMPONENT_USAGE,
      "and it ships in full"
    );
  });
});
