import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import type { CaptureGraph } from "./graph-model.ts";
import { graphSchema } from "./graph-wire.ts";
import type { LedgerRequest } from "./ledger.ts";
import { Harness } from "./model.ts";
import { rawLines } from "./raw-lines.ts";
import { segmentEventSchema } from "./segment-events.ts";
import { decode } from "./transcript-fields.ts";

export class CaptureSpool {
  private readonly db: DatabaseSync;
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
    this.db = new DatabaseSync(join(dir, "requests.sqlite"));
    this.db.exec(
      "CREATE TABLE request (id TEXT PRIMARY KEY, capture INTEGER, line INTEGER, open INTEGER)"
    );
  }

  async store(
    capture: number,
    graph: CaptureGraph,
    thread: string
  ): Promise<void> {
    const insert = this.db.prepare(`INSERT INTO request VALUES (?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET capture = excluded.capture, line = excluded.line, open = excluded.open
      WHERE excluded.open > request.open`);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const request of graph.ledger.requests) {
        insert.run(
          key(graph.ledger.harness, thread, request),
          capture,
          request.firstLine,
          request.lastLine
        );
      }
      await pipeline(
        Readable.from(spoolRows(graph)),
        createWriteStream(this.capturePath(capture), { mode: 0o600 })
      );
      this.db.exec("COMMIT");
    } catch (cause) {
      this.db.exec("ROLLBACK");
      throw cause;
    }
  }

  async load(capture: number): Promise<CaptureGraph> {
    const rows = rawLines(this.capturePath(capture));
    try {
      const head = headerRow.parse(decode((await rows.next()).value ?? ""));
      const requests: LedgerRequest[] = [];
      const nodes: CaptureGraph["nodes"] = [];
      const edges: CaptureGraph["edges"] = [];
      const segments: NonNullable<CaptureGraph["segments"]> = [];
      for await (const raw of rows) {
        const row = bodyRow.parse(decode(raw));
        switch (row.kind) {
          case SpoolKind.Request:
            requests.push(row.value);
            break;
          case SpoolKind.Node:
            nodes.push(row.value);
            break;
          case SpoolKind.Edge:
            edges.push(row.value);
            break;
          case SpoolKind.Segment:
            segments.push(row.value);
            break;
          default:
            row satisfies never;
        }
      }
      return {
        ledger: { ...head.ledger, requests },
        handbacks: head.handbacks,
        gapLines: head.gapLines,
        nodes,
        edges,
        segments,
      };
    } finally {
      await rows.return(undefined);
    }
  }

  charged(
    capture: number,
    harness: Harness,
    thread: string,
    request: LedgerRequest
  ): boolean {
    const row = this.db
      .prepare("SELECT capture, line FROM request WHERE id = ?")
      .get(key(harness, thread, request));
    const match = requestRow.safeParse(row).data;
    return match?.capture === capture && match.line === request.firstLine;
  }

  close(): void {
    this.db.close();
  }

  private capturePath(capture: number): string {
    return join(this.dir, `capture-${capture}.jsonl`);
  }
}

function* spoolRows(graph: CaptureGraph): Generator<string> {
  const { requests, ...ledger } = graph.ledger;
  yield `${JSON.stringify({ kind: SpoolKind.Header, ledger, handbacks: graph.handbacks, gapLines: graph.gapLines })}\n`;
  for (const request of requests) {
    yield `${JSON.stringify({ kind: SpoolKind.Request, value: request })}\n`;
  }
  for (const node of graph.nodes) {
    yield `${JSON.stringify({ kind: SpoolKind.Node, value: node }, omitSamples)}\n`;
  }
  for (const value of graph.segments ?? []) {
    yield `${JSON.stringify({ kind: SpoolKind.Segment, value })}\n`;
  }
  for (const edge of graph.edges) {
    yield `${JSON.stringify({ kind: SpoolKind.Edge, value: edge })}\n`;
  }
}

function key(harness: Harness, thread: string, request: LedgerRequest): string {
  if (request.counterEvidenceKey) {
    return JSON.stringify([
      harness,
      thread,
      request.source,
      request.counterEvidenceKey,
    ]);
  }
  const root = request.ownerId ?? request.id;
  const global =
    harness === Harness.Claude
      ? root.startsWith("msg_")
      : root.startsWith("resp_");
  return JSON.stringify([harness, global ? null : thread, request.id]);
}

function omitSamples(key: string, value: unknown): unknown {
  return transientEvidence.has(key) ? undefined : value;
}

const transientEvidence = new Set([
  "fingerprints",
  "committedObjectNames",
  "committedNames",
  "omittedNames",
]);
const requestRow = z.object({ capture: z.number(), line: z.number() });
const SpoolKind = {
  Header: "header",
  Request: "request",
  Node: "node",
  Edge: "edge",
  Segment: "segment",
} as const;
const headerRow = z.object({
  kind: z.literal(SpoolKind.Header),
  ledger: graphSchema.shape.ledger.omit({ requests: true }),
  handbacks: graphSchema.shape.handbacks,
  gapLines: graphSchema.shape.gapLines,
});
const bodyRow = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal(SpoolKind.Segment), value: segmentEventSchema }),
  z.object({
    kind: z.literal(SpoolKind.Request),
    value: graphSchema.shape.ledger.shape.requests.element,
  }),
  z.object({
    kind: z.literal(SpoolKind.Node),
    value: graphSchema.shape.nodes.element,
  }),
  z.object({
    kind: z.literal(SpoolKind.Edge),
    value: graphSchema.shape.edges.element,
  }),
]);
