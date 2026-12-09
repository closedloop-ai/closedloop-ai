import { describe, expect, it } from "vitest";
import {
  allocationTotals,
  attribute,
  summarizeCapture,
} from "./attribution.ts";
import { EffectVerdict } from "./effects.ts";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { NodeKind } from "./graph-model.ts";
import { LaunchDirection, routeLaunch } from "./launch-routing.ts";
import { buildFlow } from "./local-graph.ts";
import {
  ContextRole,
  Harness,
  RecordKind,
  type TranscriptRecord,
  UsageSource,
} from "./model.ts";
import { Basis, Reason, Remainder } from "./recipient.ts";
import { recordedBreakdown } from "./recorded-breakdown.ts";
import {
  cardAdmission,
  classifyAbsentLaunch,
  weightConsumers,
} from "./rules/disputed.ts";

const a = { kind: ArtifactKind.Document, id: "PRD-90" };
const b = { kind: ArtifactKind.Document, id: "PRD-10" };
const decoy = { kind: ArtifactKind.Document, id: "PRD-20" };

describe("price-free allocation", () => {
  it("preserves every measured kind and follows verified material use using appearance order", async () => {
    const graph = await getGraph([
      [
        "read",
        "Read",
        { path: "/synthetic/rules.ts" },
        {},
        "declaredName otherReference uniqueTerm",
      ],
      [
        "make-z",
        "create_document_version",
        { slug: a.id, text: "declaredName otherReference" },
        { document: { slug: a.id, version: { number: 1, id: "version-a" } } },
      ],
      [
        "make-a",
        "create_document_version",
        { slug: b.id, text: "uniqueTerm" },
        { document: { slug: b.id, version: { number: 1, id: "version-b" } } },
      ],
    ]);
    const result = attribute(graph);
    expect(result.rows[0]?.allocations).toEqual([
      {
        basis: Basis.Use,
        reason: Reason.TracedUse,
        recipient: a,
        units: { input: 5, output: 3, cache_read: 2 },
        usageBreakdown: {
          own: { input: 5, output: 3, cache_read: 0 },
          setup: { cache_read: 2 },
        },
        cardAdmitted: false,
      },
      {
        basis: Basis.Use,
        reason: Reason.TracedUse,
        recipient: b,
        units: { input: 2, output: 2, cache_read: 2 },
        usageBreakdown: {
          own: { input: 2, output: 2, cache_read: 0 },
          setup: { cache_read: 2 },
        },
        cardAdmitted: false,
      },
    ]);
    expect(allocationTotals(result.rows)).toEqual(result.totals);
    expect(
      summarizeCapture(graph).processMix[0]?.[1].items.map(
        ({ artifact }) => artifact.id
      )
    ).toEqual([a.id, b.id]);
  });

  it("keeps contradictory mutations in Unknown even when the request has a scope", async () => {
    const graph = await getGraph(
      [
        [
          "conflict",
          "update_document",
          { slug: a.id },
          { document: { slug: b.id, changed: true } },
        ],
      ],
      `Update ${a.id}`
    );
    const result = attribute(graph);
    expect(result.rows[0]?.allocations).toMatchObject([
      {
        recipient: { kind: Remainder.Unknown },
        reason: Reason.Conflict,
        cardAdmitted: false,
      },
    ]);
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it("requires returned write claims to agree and distinguishes explicit no-ops", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    const committed = {
      operationId: "clop_operation-test",
      outcome: "committed",
    };
    const result = { id, slug: a.id, latestVersion: 1 };
    const graph = await getGraph([
      [
        "matching",
        "mcp__closedloop__create-document",
        { operationId: "operation-test" },
        {},
        `Output:\n${JSON.stringify({
          ...result,
          operationReceipt: {
            ...committed,
            targetArtifactId: id,
            targetSlug: a.id,
          },
        })}`,
      ],
      [
        "target",
        "mcp__closedloop__create-document",
        {},
        { ...result, operationReceipt: { ...committed, targetSlug: b.id } },
      ],
      [
        "identity",
        "mcp__closedloop__create-document",
        { receiptId: "different-operation" },
        { ...result, operationReceipt: committed },
      ],
      [
        "kind",
        "mcp__closedloop__create-document",
        {},
        {
          ...result,
          operationReceipt: { ...committed, operationKind: "updateFields" },
        },
      ],
      [
        "contradictory-failure",
        "mcp__closedloop__create-document",
        {},
        { ...result, success: false, operationReceipt: committed },
      ],
      [
        "contradictory-change",
        "mcp__closedloop__create-document",
        {},
        { ...result, changed: false, operationReceipt: committed },
      ],
      [
        "noop",
        "mcp__closedloop__create-document",
        {},
        {
          ...result,
          operationReceipt: { operationId: "old", outcome: "noOp" },
        },
      ],
      [
        "empty-change",
        "mcp__closedloop__create-document",
        {},
        { ...result, operationReceipt: { ...committed, changedFields: [] } },
      ],
      [
        "unknown-outcome",
        "mcp__closedloop__create-document",
        {},
        {
          ...result,
          operationReceipt: { ...committed, outcome: "newOutcome" },
        },
      ],
      [
        "incomplete-receipt",
        "mcp__closedloop__create-document",
        {},
        { ...result, operationReceipt: { outcome: "committed" } },
      ],
      [
        "unstructured",
        "mcp__closedloop__create-document",
        {},
        {},
        "Nothing to commit",
      ],
    ]);
    expect(graph.nodes.map(({ effectVerdict }) => effectVerdict)).toEqual([
      EffectVerdict.Verified,
      EffectVerdict.Conflict,
      EffectVerdict.Conflict,
      EffectVerdict.Conflict,
      EffectVerdict.Conflict,
      EffectVerdict.Conflict,
      EffectVerdict.Noop,
      EffectVerdict.Noop,
      EffectVerdict.Unverified,
      EffectVerdict.Unverified,
      EffectVerdict.Noop,
    ]);
    expect(
      graph.nodes.filter((node) => node.effect).map(({ effect }) => effect)
    ).toEqual([a]);
  });

  it("preserves identical replayed writes and invalidates conflicting observations", async () => {
    const first = { slug: a.id, changed: true };
    const graph = await getGraph([
      ["stable", "update_document", { slug: a.id }, first],
      ["stable", "update_document", { slug: a.id }, { ...first }],
      ["different-result", "update_document", { slug: a.id }, first],
      [
        "different-result",
        "update_document",
        { slug: a.id },
        { ...first, slug: b.id },
      ],
      [
        "different-call",
        "update_document",
        { slug: a.id, content: "first body" },
        first,
      ],
      [
        "different-call",
        "update_document",
        { slug: a.id, content: "different body" },
        first,
      ],
    ]);
    expect(
      graph.nodes.map(({ effect, effectVerdict }) => [effect, effectVerdict])
    ).toEqual([
      [a, EffectVerdict.Verified],
      [undefined, EffectVerdict.Conflict],
      [undefined, EffectVerdict.Conflict],
    ]);
    expect(summarizeCapture(graph).uncertainWrites).toEqual([
      [1, 0],
      [2, 0],
    ]);
  });

  it("accepts a legacy no-op with the matching UUID and no returned slug", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    const different = "bbbbbbbb-0000-4000-8000-000000000002";
    const graph = await getGraph([
      ["no-op", "update_document", { documentId: id }, { id, changed: false }],
      [
        "wrong",
        "update_document",
        { documentId: id },
        { id: different, changed: false },
      ],
    ]);
    expect(graph.nodes.map(({ effectVerdict }) => effectVerdict)).toEqual([
      EffectVerdict.Noop,
      EffectVerdict.Conflict,
    ]);
    expect(summarizeCapture(graph).uncertainWrites).toEqual([[1, 0]]);
  });

  it("credits the exact URL returned by a standalone pull request create", async () => {
    const url = "https://github.com/example/closedloop-ai/pull/92";
    const heredoc =
      "gh pr create -R example/closedloop-ai --body-file - <<'EOF'\nNotes\nEOF";
    const graph = await getGraph([
      ["valid", "Bash", { command: heredoc }, {}, url],
      ["compound", "Bash", { command: `${heredoc}\necho '${url}'` }, {}, url],
      ["wrong", "Bash", { command: "gh pr create -R example/other" }, {}, url],
      ["dry", "Bash", { command: "gh pr create --dry-run" }, {}, url],
      [
        "narration",
        "Bash",
        { command: "gh pr create" },
        {},
        `A reference to ${url}`,
      ],
      [
        "competing-fields",
        "Bash",
        { command: "gh pr create" },
        { url: "https://github.com/example/another-repo/pull/10" },
        url,
      ],
    ]);
    expect(graph.nodes.map(({ effectVerdict }) => effectVerdict)).toEqual([
      EffectVerdict.Verified,
      EffectVerdict.Unverified,
      EffectVerdict.Conflict,
      EffectVerdict.Noop,
      EffectVerdict.Unverified,
      EffectVerdict.Conflict,
    ]);
    expect(
      graph.nodes.filter(({ effect }) => effect).map(({ effect }) => effect)
    ).toEqual([
      {
        kind: ArtifactKind.PullRequest,
        repo: "example/closedloop-ai",
        id: "92",
      },
    ]);
  });

  it("distinguishes completed local conversation from an unresolved task", async () => {
    const local = await getGraph(
      [["local", "tool", {}, {}]],
      "What time is it?"
    );
    const end = local.nodes.at(-1);
    if (end) {
      local.nodes.push({
        ...end,
        index: local.nodes.length,
        line: end.line + 2,
        kind: NodeKind.Answer,
        answerFinal: true,
        requestId: undefined,
      });
    }
    const unresolved = await getGraph(
      [["unknown", "tool", {}, {}]],
      "Handle this"
    );
    expect(attribute(local).rows[0]?.allocations[0]?.recipient.kind).toBe(
      Remainder.Other
    );
    expect(attribute(unresolved).rows[0]?.allocations[0]?.recipient.kind).toBe(
      Remainder.Unknown
    );
  });

  it("splits proven consumers and excludes the decoy while keeping receiptless admission off", () => {
    expect(
      weightConsumers([
        { artifact: a, proved: true },
        { artifact: b, proved: true },
        { artifact: decoy, proved: false },
      ])
    ).toEqual([
      { artifact: a, weight: 1 },
      { artifact: b, weight: 1 },
    ]);
    expect(
      weightConsumers([
        { artifact: a, proved: true, weight: 2 },
        { artifact: b, proved: true, weight: 1 },
        { artifact: decoy, proved: false, weight: 99 },
      ])
    ).toEqual([
      { artifact: a, weight: 2 },
      { artifact: b, weight: 1 },
    ]);
    const three = [a, b, decoy].map((artifact) => ({ artifact, proved: true }));
    expect(weightConsumers(three).map(({ weight }) => weight)).toEqual([
      1, 1, 1,
    ]);
    expect(cardAdmission(false)).toBe(false);
    expect(cardAdmission(true)).toBe(true);
  });

  it("keeps launch mixes directional and gives an ambiguous launch each link's equal share", () => {
    const first = {
      confirmed: true,
      malformedParentWrite: false,
      missingParentCall: false,
      childProduced: mix(a, 1, b, 3),
      parentUsed: mix(decoy, 1),
    };
    const second = {
      ...first,
      childProduced: mix(decoy, 1),
      parentUsed: mix(a, 1),
    };
    expect(
      routeLaunch(LaunchDirection.Parent, [first, second]).map(
        ({ recipient, weight }) => [recipient, weight]
      )
    ).toEqual([
      [a, 0.25],
      [b, 0.75],
      [decoy, 1],
    ]);
    expect(
      routeLaunch(LaunchDirection.Child, [first, second]).map(
        ({ recipient, weight }) => [recipient, weight]
      )
    ).toEqual([
      [decoy, 1],
      [a, 1],
    ]);
    expect(classifyAbsentLaunch(true)).toBe("unknown");
    expect(classifyAbsentLaunch(false)).toBe("orchestration");
    expect(classifyAbsentLaunch(false, "unknown")).toBe("unknown");
  });

  it("distinguishes a genuinely absent confirmed launch call from a malformed parent write", () => {
    const absent = {
      confirmed: true,
      malformedParentWrite: false,
      missingParentCall: true,
      childProduced: { known: true, items: [] },
      parentUsed: { known: false, items: [] },
    };
    expect(routeLaunch(LaunchDirection.Child, [absent])).toMatchObject([
      { recipient: { kind: Remainder.Other }, reason: Reason.Orchestration },
    ]);
    expect(
      routeLaunch(LaunchDirection.Child, [
        { ...absent, childProduced: mix(a, 2, b, 1) },
      ])
    ).toMatchObject([
      { recipient: a, weight: 2 / 3 },
      { recipient: b, weight: 1 / 3 },
    ]);
    expect(
      routeLaunch(LaunchDirection.Child, [
        {
          ...absent,
          childProduced: { known: false, items: [] },
          parentUsed: { known: true, items: [] },
        },
      ])
    ).toMatchObject([
      { recipient: { kind: Remainder.Unknown }, reason: Reason.MissingLaunch },
    ]);
    expect(
      routeLaunch(LaunchDirection.Child, [
        { ...absent, malformedParentWrite: true, childProduced: mix(a, 1) },
      ])
    ).toMatchObject([
      { recipient: { kind: Remainder.Unknown }, reason: Reason.Conflict },
    ]);
  });

  it("adds a positive recorded gap to Unknown once and respects the sub-cent excess ruling", () => {
    const missing = { kind: Remainder.Unknown } as const;
    expect(
      recordedBreakdown(
        1000,
        [
          { recipient: a, amount: 800 },
          { recipient: missing, amount: 80 },
        ],
        100
      )
    ).toEqual([
      { recipient: a, amount: 800 },
      { recipient: missing, amount: 200 },
    ]);
    expect(
      recordedBreakdown(1000, [{ recipient: a, amount: 1099 }], 100)
    ).toEqual([{ recipient: a, amount: 1099 }]);
    expect(
      recordedBreakdown(1000, [{ recipient: a, amount: 1100 }], 100)
    ).toBeUndefined();
    expect(recordedBreakdown(1000, [], 100)).toBeUndefined();
  });
});

function mix(
  artifact: Artifact,
  weight: number,
  other?: Artifact,
  otherWeight = 1
) {
  return {
    known: true,
    items: [
      { artifact, weight },
      ...(other ? [{ artifact: other, weight: otherWeight }] : []),
    ],
  };
}

type Action = [
  string,
  string,
  Record<string, unknown>,
  Record<string, unknown>,
  string?,
];

function getGraph(actions: readonly Action[], prompt?: string) {
  let line = 1;
  const rows: TranscriptRecord[] = [];
  if (prompt) {
    rows.push({
      kind: RecordKind.Context,
      line: line++,
      role: ContextRole.Human,
      text: prompt,
    });
  }
  for (const [id, name, args, data, text] of actions) {
    rows.push(
      {
        id: `usage:${id}`,
        line: line++,
        kind: RecordKind.Usage,
        source: UsageSource.Assistant,
        units: { input: 7, output: 5, cache_read: 4 },
      },
      {
        id,
        line: line++,
        kind: RecordKind.Call,
        name,
        args,
        requestId: `usage:${id}`,
      },
      { id, line: line++, kind: RecordKind.Result, data, text: text ?? "" }
    );
  }
  return buildFlow(rows, Harness.Claude);
}
