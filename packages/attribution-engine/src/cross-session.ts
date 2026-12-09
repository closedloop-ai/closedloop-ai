import { DatabaseSync, type StatementSync } from "node:sqlite";
import { z } from "zod";
import {
  launchPairs,
  materializeLaunches,
  pathPairs,
  schema,
  transfers,
} from "./cross-schema.ts";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { FingerprintRole } from "./fingerprints.ts";
import {
  type CaptureGraph,
  EdgeKind,
  type Node,
  Operation,
} from "./graph-model.ts";
import { processAtLine } from "./ledger.ts";
import { DiagnosticReason, type ThreadRecord } from "./model.ts";
import { decode } from "./transcript-fields.ts";

type Endpoint = { capture: number; node: number };

export type CrossEdge = {
  artifact?: Artifact;
  from: Endpoint;
  kind: EdgeKind;
  to?: Endpoint;
  weight: number;
};

export const LaunchProof = {
  ProcessChain: "process_chain",
  CommandItem: "command_item",
  InheritedStamp: "inherited_stamp",
} as const;

export type ConfirmedLaunch = {
  childCapture: number;
  childProcess: number;
  parentCapture: number;
  parentNode: number;
  parentProcess: number;
  parentCall?: "absent" | "ambiguous";
  proof?: (typeof LaunchProof)[keyof typeof LaunchProof];
};

export class CrossSessionIndex {
  private readonly db: DatabaseSync;
  private sealed = false;

  constructor(path = ":memory:", options: { disposable?: boolean } = {}) {
    this.db = new DatabaseSync(path);
    if (options.disposable) {
      this.db.exec("PRAGMA synchronous=OFF");
    }
    this.db.exec(schema);
  }

  add(name: string, capture: CaptureGraph, payer = ""): number {
    if (this.sealed) {
      throw new Error(
        "Cannot add captures after sealing cross-session evidence"
      );
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const { lastInsertRowid } = this.db
        .prepare(
          "INSERT INTO capture(name, through, gap, payer) VALUES (?, ?, ?, ?)"
        )
        .run(
          name,
          observedThrough(capture),
          Number(hasCaptureGap(capture)),
          payer
        );
      const id = Number(lastInsertRowid);
      this.addFacts(id, capture.nodes, capture.ledger.threads);
      const putStart = this.db.prepare(
        "INSERT INTO starts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const [process, thread] of capture.ledger.threads.entries()) {
        const stamp = millis(thread.launchAt ?? thread.time);
        if (stamp !== null) {
          putStart.run(
            id,
            thread.id,
            process,
            thread.parentId ?? null,
            stamp,
            thread.launchId ?? null,
            thread.launchParentId ?? null,
            millis(thread.launchParentTime),
            thread.commandLaunch ?? null,
            thread.commandParentId ?? null,
            thread.stampAt ?? null,
            thread.stampParentId ?? null,
            millis(thread.stampParentTime)
          );
        }
      }
      this.db.exec("COMMIT");
      return id;
    } catch (cause) {
      this.db.exec("ROLLBACK");
      throw cause;
    }
  }

  seal(): void {
    if (!this.sealed) {
      this.db.exec(transfers);
      this.db.exec(materializeLaunches(false));
      this.db.exec(materializeLaunches(true));
      this.sealed = true;
    }
  }

  edges(capture: number): CrossEdge[] {
    this.requireSealed();
    const result: CrossEdge[] = [];
    for (const raw of this.db
      .prepare(
        "SELECT * FROM scope_edge WHERE capture = ? ORDER BY node, rowid"
      )
      .iterate(capture)) {
      const row = scopeRow.parse(raw);
      const artifact = parseArtifact(row.artifact);
      if (artifact) {
        result.push({
          from: { capture, node: row.node },
          kind: row.kind,
          artifact,
          weight: row.weight,
        });
      }
    }
    result.push(...this.fingerprintEdges(capture));
    for (const raw of this.db.prepare(pathPairs).iterate(capture)) {
      result.push(pairEdge(raw, capture, EdgeKind.PathScope));
    }
    for (const launch of this.launches(capture)) {
      if (launch.parentCapture === capture && launch.parentNode >= 0) {
        result.push({
          from: { capture, node: launch.parentNode },
          kind: EdgeKind.Launch,
          weight: 1,
          to: { capture: launch.childCapture, node: 0 },
        });
      }
    }
    return result;
  }

  fingerprintEdges(capture: number): CrossEdge[] {
    this.requireSealed();
    return this.db
      .prepare(
        "SELECT sn, dn, dc AS dst, artifact, MAX(weight) weight FROM transfer WHERE sc = ? GROUP BY sn, dn, dc, artifact ORDER BY sn, dst, dn"
      )
      .all(capture)
      .map((raw) => pairEdge(raw, capture, EdgeKind.Fingerprint));
  }

  launches(capture: number, paying = false): ConfirmedLaunch[] {
    this.requireSealed();
    return this.db
      .prepare(launchPairs(paying))
      .all(capture, capture)
      .map((raw) => {
        const row = launchRow.parse(raw);
        return {
          childCapture: row.dst,
          childProcess: row.process,
          parentCapture: row.src,
          parentNode: row.sn,
          parentProcess: row.parent_process,
          ...(row.proof === 1 && { proof: LaunchProof.ProcessChain }),
          ...(row.proof === 2 && { proof: LaunchProof.CommandItem }),
          ...(row.proof === 3 && { proof: LaunchProof.InheritedStamp }),
          ...(row.sn === -1 && { parentCall: "absent" as const }),
          ...(row.sn === -2 && { parentCall: "ambiguous" as const }),
        };
      });
  }

  close(): void {
    this.db.close();
  }

  private requireSealed(): void {
    if (!this.sealed) {
      throw new Error("Seal cross-session evidence before reading connections");
    }
  }

  private addFacts(
    capture: number,
    nodes: readonly Node[],
    threads: readonly ThreadRecord[]
  ): void {
    const scope = this.db.prepare(
      "INSERT INTO scope_edge VALUES (?, ?, ?, ?, ?)"
    );
    const path = this.db.prepare(
      "INSERT INTO touched_path VALUES (?, ?, ?, ?, ?, ?)"
    );
    const phrase = this.db.prepare(
      "INSERT INTO fingerprint VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    const step = this.db.prepare(
      "INSERT INTO launch_step VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    const claim = this.db.prepare(
      "INSERT INTO launch_claim VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    const command = this.db.prepare(
      "INSERT INTO command_launch VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    const wrappers = new Map(
      nodes
        .filter((node) => node.operation === Operation.Launch && node.stepId)
        .map((node) => [node.stepId, node])
    );
    for (const node of nodes) {
      const at = millis(node.resultTime ?? node.time);
      for (const [kind, artifact] of localFacts(node)) {
        scope.run(capture, node.index, kind, JSON.stringify(artifact), 1);
      }
      if (at === null) {
        continue;
      }
      addPaths(path, capture, node, at);
      addFingerprints(phrase, capture, node, at);
      if (node.operation === Operation.Launch) {
        const site = launchSite(node, threads);
        addClaims(claim, capture, node, at, site);
        addStep(step, capture, node, site);
      }
      if (node.executionItem && node.nestedIn) {
        const launch = wrappers.get(node.nestedIn);
        if (launch) {
          addStep(
            command,
            capture,
            launch,
            launchSite(launch, threads),
            node.stepId
          );
        }
      }
    }
  }
}

function* localFacts(node: Node): Generator<readonly [EdgeKind, Artifact]> {
  for (const artifact of node.evidence.artifacts) {
    yield [EdgeKind.IdReference, artifact];
  }
  if (node.scope) {
    yield [EdgeKind.TaskScope, node.scope];
  }
  if (node.branch) {
    yield [EdgeKind.PathScope, node.branch];
  }
  if (node.effect) {
    yield [EdgeKind.Effect, node.effect];
  }
}

function pairEdge(raw: unknown, capture: number, kind: EdgeKind): CrossEdge {
  const row = pairRow.parse(raw);
  return {
    from: { capture, node: row.sn },
    to: { capture: row.dst, node: row.dn },
    kind,
    artifact: parseArtifact(row.artifact),
    weight: row.weight ?? 1,
  };
}

function parseArtifact(value: string | null): Artifact | undefined {
  return value ? artifactSchema.safeParse(decode(value)).data : undefined;
}

function millis(time: string | undefined): number | null {
  const numeric = time ? Date.parse(time) : Number.NaN;
  return Number.isFinite(numeric) ? numeric : null;
}

function observedThrough(graph: CaptureGraph): number | null {
  let latest = Number.NEGATIVE_INFINITY;
  for (const node of graph.nodes) {
    latest = Math.max(
      latest,
      millis(node.time) ?? Number.NEGATIVE_INFINITY,
      millis(node.resultTime) ?? Number.NEGATIVE_INFINITY
    );
  }
  for (const request of graph.ledger.requests) {
    latest = Math.max(latest, millis(request.time) ?? Number.NEGATIVE_INFINITY);
  }
  return Number.isFinite(latest) ? latest : null;
}

function hasCaptureGap(graph: CaptureGraph): boolean {
  const diagnostics = graph.ledger.diagnostics;
  return Boolean(
    graph.gapLines?.length ||
      diagnostics[DiagnosticReason.MalformedJson] ||
      diagnostics[DiagnosticReason.MalformedRecord] ||
      diagnostics[DiagnosticReason.TruncatedCompression]
  );
}

const artifactSchema = z.object({
  kind: z.enum(ArtifactKind),
  id: z.string(),
  repo: z.string().optional(),
});
const scopeRow = z.object({
  node: z.number(),
  kind: z.enum(EdgeKind),
  artifact: z.string(),
  weight: z.number(),
});
const pairRow = z.object({
  sn: z.number(),
  dn: z.number(),
  dst: z.number(),
  artifact: z.string().nullable(),
  weight: z.number().optional(),
});
const launchRow = z.object({
  src: z.number(),
  dst: z.number(),
  sn: z.number(),
  process: z.number(),
  parent_process: z.number(),
  proof: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
});

function addPaths(
  query: StatementSync,
  capture: number,
  node: Node,
  at: number
): void {
  const changed = node.operation === Operation.Edit && node.failed === false;
  const target = changed ? (node.branch ?? node.scope) : undefined;
  for (const path of node.evidence.paths) {
    query.run(
      capture,
      node.index,
      path,
      at,
      Number(changed),
      target ? JSON.stringify(target) : null
    );
  }
}

function addFingerprints(
  query: StatementSync,
  capture: number,
  node: Node,
  at: number
): void {
  for (const fragment of node.fingerprints ?? []) {
    const artifact =
      fragment.role === FingerprintRole.Sink ? node.effect : undefined;
    if (fragment.role === FingerprintRole.Sink && !artifact) {
      continue;
    }
    for (const window of fragment.windows) {
      query.run(
        capture,
        node.index,
        fragment.role,
        window.hash,
        at,
        fragment.path ?? null,
        window.start,
        window.end,
        window.bytes,
        artifact ? JSON.stringify(artifact) : null
      );
    }
  }
}

function addClaims(
  query: StatementSync,
  capture: number,
  node: Node,
  at: number,
  site: LaunchSite
): void {
  const called = millis(node.time);
  if (
    node.failed !== false ||
    node.resultLine === undefined ||
    called === null
  ) {
    return;
  }
  for (const [appearance, child] of (node.resultThreadRefs ?? []).entries()) {
    query.run(
      capture,
      node.index,
      child,
      called,
      at,
      site.thread ?? null,
      site.process,
      appearance,
      Number(node.tool?.toLowerCase() === "agent")
    );
  }
}

function addStep(
  query: StatementSync,
  capture: number,
  node: Node,
  site: LaunchSite,
  stepId = node.stepId
): void {
  const at = millis(node.time);
  if (stepId && site.thread && at !== null) {
    query.run(
      capture,
      node.index,
      stepId,
      site.thread,
      at,
      millis(node.launchEnded ?? node.resultTime),
      site.process
    );
  }
}

type LaunchSite = { process: number; thread?: string };

function launchSite(node: Node, threads: readonly ThreadRecord[]): LaunchSite {
  const process = processAtLine(threads, node.line);
  return { process, thread: threads[process]?.id };
}
