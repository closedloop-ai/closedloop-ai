import { describe, expect, it } from "vitest";
import { CrossSessionIndex } from "./cross-session.ts";
import { EffectVerdict } from "./effects.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { fingerprints } from "./fingerprints.ts";
import { EdgeKind } from "./graph-model.ts";
import { buildFlow } from "./local-graph.ts";
import {
  ContextRole,
  Harness,
  RecordKind,
  type TranscriptRecord,
} from "./model.ts";

describe("cross-session graph", () => {
  it("connects all five evidence kinds and never treats a bare reference as a settled effect", async () => {
    const graph = new CrossSessionIndex();
    try {
      const body = sampleBody();
      const source = graph.add(
        "source",
        await buildFlow(
          [
            context(1, 1, ContextRole.Human, "Fix ISS-2"),
            {
              ...call(2, 2, "switch", "Bash", {
                command: "git switch -c feat/example",
              }),
              cwd: "/repo",
            },
            result(3, 3, "switch", {}),
            context(4, 4, ContextRole.Assistant, body),
            context(
              5,
              5,
              ContextRole.Assistant,
              "Could mention ISS-2 or ISS-3"
            ),
          ],
          Harness.Claude
        )
      );
      const target = graph.add(
        "target",
        await buildFlow(
          [
            call(1, 8, "save", "mcp__closedloop__create_document_version", {
              slug: "PRD-8",
              content: body,
            }),
            result(2, 9, "save", {
              document: {
                slug: "PRD-8",
                version: { id: "saved-version", number: 2, content: body },
              },
            }),
          ],
          Harness.Codex
        )
      );
      graph.seal();
      const edges = graph.edges(source);
      expect(edges.map(({ kind }) => kind)).toEqual(
        expect.arrayContaining([
          EdgeKind.IdReference,
          EdgeKind.PathScope,
          EdgeKind.TaskScope,
          EdgeKind.Fingerprint,
        ])
      );
      expect(edges.filter(({ kind }) => kind === EdgeKind.Fingerprint)).toEqual(
        [
          {
            from: { capture: source, node: 2 },
            to: { capture: target, node: 0 },
            kind: EdgeKind.Fingerprint,
            artifact: { id: "PRD-8", kind: ArtifactKind.Document },
            weight: expect.any(Number),
          },
        ]
      );
      expect(
        graph.edges(source).some(({ kind }) => kind === EdgeKind.Effect)
      ).toBe(false);
      expect(graph.edges(target)).toContainEqual({
        from: { capture: target, node: 0 },
        kind: EdgeKind.Effect,
        artifact: { id: "PRD-8", kind: ArtifactKind.Document },
        weight: 1,
      });
    } finally {
      graph.close();
    }
  });

  it("rejects prior prompt text, unverified saves and matches with no disjoint evidence", async () => {
    const graph = new CrossSessionIndex();
    try {
      const body = sampleBody();
      const source = graph.add(
        "source",
        await buildFlow(
          [
            context(1, 0, ContextRole.Human, body),
            context(2, 1, ContextRole.Assistant, body),
          ],
          Harness.Claude
        )
      );
      const target = graph.add(
        "target",
        await buildFlow(
          [
            call(1, 8, "save", "mcp__closedloop__create_document_version", {
              slug: "PRD-8",
              content: body,
            }),
            result(2, 9, "save", {
              document: {
                slug: "PRD-8",
                version: { id: "saved-version", number: 2, content: body },
              },
            }),
            call(3, 10, "unverified", "mcp__closedloop__update_document", {
              slug: "PRD-9",
              content: body,
            }),
            result(4, 11, "unverified", { document: { slug: "PRD-9" } }),
          ],
          Harness.Codex
        )
      );
      graph.seal();
      expect(
        graph.edges(source).filter(({ kind }) => kind === EdgeKind.Fingerprint)
      ).toEqual([]);
      expect(
        graph
          .edges(target)
          .filter(({ kind }) => kind === EdgeKind.Effect)
          .map(({ artifact }) => artifact?.id)
      ).toEqual(["PRD-8"]);
    } finally {
      graph.close();
    }
  });

  it("quarantines conflicting identity and rejects no-ops and repeated version results", async () => {
    const graph = await buildFlow(
      [
        call(1, 1, "conflict", "update_issue", { slug: "ISS-9" }),
        result(2, 2, "conflict", { issue: { slug: "ISS-8", changed: true } }),
        call(3, 3, "change", "update_issue", {
          slug: "ISS-9",
          status: "CANCELED",
          expectedStatus: "IN_PROGRESS",
        }),
        result(4, 4, "change", {
          issue: { slug: "ISS-9", status: "CANCELED" },
        }),
        call(5, 5, "repeat", "update_issue", {
          slug: "ISS-9",
          status: "CANCELED",
        }),
        result(6, 6, "repeat", {
          issue: { slug: "ISS-9", status: "CANCELED", changed: false },
        }),
      ],
      Harness.Claude
    );
    expect(
      graph.nodes.map(({ effect, effectVerdict }) => [
        effect?.id,
        effectVerdict,
      ])
    ).toEqual([
      [undefined, EffectVerdict.Conflict],
      ["ISS-9", EffectVerdict.Verified],
      [undefined, EffectVerdict.Noop],
    ]);
  });

  it("joins confirmed return IDs to each launch process and omits ambiguous and stale starts", async () => {
    const graph = new CrossSessionIndex();
    try {
      const thread = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
      const other = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
      const parent = graph.add(
        "parent",
        await buildFlow(
          [
            start(1, 0, "parent"),
            call(2, 1, "a", "Agent", {}),
            result(3, 2, "a", { agentId: thread }),
            call(4, 1300, "b", "Agent", {}),
            result(5, 1301, "b", { agentId: thread }),
            call(6, 1302, "c", "Agent", {}),
            result(7, 1303, "c", { agentId: other }),
            call(8, 1304, "d", "Agent", {}),
            result(9, 1305, "d", { agentId: other }),
          ],
          Harness.Claude
        )
      );
      const child = graph.add(
        "child",
        await buildFlow(
          [
            start(1, 3, thread),
            { ...start(2, 1304, thread), resumed: true },
            { ...start(3, 2400, thread), resumed: true },
          ],
          Harness.Codex
        )
      );
      const ambiguous = graph.add(
        "ambiguous",
        await buildFlow([start(1, 1306, other)], Harness.Codex)
      );
      graph.seal();
      expect(graph.launches(parent)).toEqual([
        {
          parentCapture: parent,
          parentNode: 0,
          parentProcess: 0,
          childCapture: child,
          childProcess: 0,
        },
        {
          parentCapture: parent,
          parentNode: 1,
          parentProcess: 0,
          childCapture: child,
          childProcess: 1,
        },
      ]);
      expect(graph.launches(ambiguous)).toEqual([]);
    } finally {
      graph.close();
    }
  });

  it("samples shared spans in shifted text without storing readable words", () => {
    const body = sampleBody();
    const original = fingerprints(body);
    const shifted = fingerprints(
      `prefix introductory\n${body.replaceAll(" ", "   ")}\nlast`
    );
    expect(original.length).toBeGreaterThan(0);
    expect(
      original.every((window) =>
        shifted.some(({ hash }) => hash === window.hash)
      )
    ).toBe(true);
    expect(fingerprints("repeat ".repeat(100))).toEqual([]);
  });
});

function sampleBody() {
  return Array.from(
    { length: 250 },
    (_value, i) => `purposeful-evidence-element-${i}`
  ).join(" ");
}

function time(second: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
}

function start(
  line: number,
  second: number,
  id: string
): Extract<TranscriptRecord, { kind: typeof RecordKind.Thread }> {
  return {
    kind: RecordKind.Thread,
    id,
    sessionId: id,
    line,
    time: time(second),
  };
}

function context(
  line: number,
  second: number,
  role: ContextRole,
  text: string
): TranscriptRecord {
  return {
    kind: RecordKind.Context,
    line,
    role,
    text,
    cwd: "/repo",
    time: time(second),
  };
}

function call(
  line: number,
  second: number,
  id: string,
  name: string,
  args: Record<string, unknown>
): Extract<TranscriptRecord, { kind: typeof RecordKind.Call }> {
  return {
    kind: RecordKind.Call,
    line,
    time: time(second),
    cwd: "/repo",
    id,
    name,
    args,
  };
}

function result(
  line: number,
  second: number,
  id: string,
  data: Record<string, unknown>
): TranscriptRecord {
  return {
    kind: RecordKind.Result,
    line,
    time: time(second),
    cwd: "/repo",
    id,
    data,
    text: "",
  };
}
