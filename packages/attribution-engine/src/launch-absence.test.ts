import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CorpusLinks } from "./corpus-links.ts";
import { CaptureSpool } from "./corpus-spool.ts";
import { CrossSessionIndex } from "./cross-session.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import {
  ContextRole,
  DiagnosticReason,
  Harness,
  RecordKind,
  type TranscriptRecord,
} from "./model.ts";
import { Reason, Remainder } from "./recipient.ts";

describe("absence in a confirmed parent capture", () => {
  it.each([
    { mode: "settled child", settles: true, reason: Reason.PeerWork },
    { mode: "empty child", reason: Reason.Orchestration },
    { mode: "unfinished parent", settles: true, reason: Reason.MissingLaunch },
    { mode: "damaged capture", settles: true, reason: Reason.MissingLaunch },
    { mode: "pending parent write", settles: true, reason: Reason.Conflict },
  ])("routes the leftover with $mode", async ({ mode, settles, reason }) => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-absence-"));
    const spool = new CaptureSpool(dir);
    const index = new CrossSessionIndex();
    try {
      const parent = await buildFlow(parentRecords(mode), Harness.Claude);
      const child = await buildFlow(
        childRecords(settles === true),
        Harness.Claude
      );
      const parentId = index.add("parent", parent);
      const childId = index.add("child", child);
      await spool.store(parentId, parent, "parent");
      await spool.store(childId, child, "child");
      index.seal();
      const options = await new CorpusLinks(spool, index).options(childId);
      expect(options.child?.get(0)).toMatchObject([
        {
          reason,
          recipient: expectedRecipient(reason),
        },
      ]);
    } finally {
      index.close();
      spool.close();
      await rm(dir, { recursive: true });
    }
  });
});

function expectedRecipient(reason: Reason) {
  switch (reason) {
    case Reason.PeerWork:
      return { id: "PRD-50", kind: ArtifactKind.Document };
    case Reason.Orchestration:
      return { kind: Remainder.Other };
    default:
      return { kind: Remainder.Unknown };
  }
}

function parentRecords(mode: string): TranscriptRecord[] {
  const records: TranscriptRecord[] = [
    {
      kind: RecordKind.Thread,
      id: "parent",
      sessionId: "parent",
      line: 1,
      time: at(1),
    },
    {
      kind: RecordKind.Context,
      role: ContextRole.Human,
      text: "Plan the exhibit.",
      line: 2,
      time: at(2),
    },
  ];
  if (mode === "damaged capture") {
    records.push({
      kind: RecordKind.Diagnostic,
      reason: DiagnosticReason.MalformedJson,
      line: 3,
    });
  }
  if (mode === "pending parent write") {
    records.push({
      kind: RecordKind.Call,
      id: "pending",
      name: "create_document",
      args: { content: "A post-launch edit." },
      line: 3,
      time: at(6),
    });
  }
  if (mode !== "unfinished parent") {
    records.push({
      kind: RecordKind.Context,
      role: ContextRole.Assistant,
      text: "Work continued.",
      line: 4,
      time: at(8),
    });
  }
  return records;
}

function childRecords(settles: boolean): TranscriptRecord[] {
  return [
    {
      kind: RecordKind.Thread,
      id: "child",
      sessionId: "child",
      launchParentId: "parent",
      line: 1,
      time: at(5),
    },
    {
      kind: RecordKind.Context,
      role: ContextRole.Assistant,
      text: "Child work.",
      line: 2,
      time: at(6),
    },
    ...(settles ? wroteDocument : []),
  ];
}

function at(second: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
}

const wroteDocument: TranscriptRecord[] = [
  {
    kind: RecordKind.Call,
    id: "document",
    name: "create_document",
    args: { slug: "PRD-50" },
    line: 3,
    time: at(7),
  },
  {
    kind: RecordKind.Result,
    id: "document",
    data: { slug: "PRD-50", changed: true },
    text: "",
    line: 4,
    time: at(8),
  },
];
