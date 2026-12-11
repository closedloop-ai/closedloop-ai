import { z } from "zod";
import { EffectVerdict } from "../effects.ts";
import { artifactKey, stablePath } from "../evidence-terms.ts";
import { materialDigest, minimumFingerprintText } from "../fingerprints.ts";
import { type Edge, EdgeKind, type Node, Operation } from "../graph-model.ts";
import { explicitFilePath } from "../handback-transport.ts";
import type { CallRecord, ResultRecord } from "../model.ts";
import { Detector } from "./detectors.ts";

type AncestorCheck = (from?: string, to?: string) => boolean;
type Anchor = { node: Node; digest: string; recordId?: string };
type Read = { node: Node; recordId?: string };
type Window = {
  before?: Anchor;
  parentRecordId?: string;
  reads: Map<string, Read | null>;
  write: Node;
};
type Witness = { before: Anchor; read: Node; after: Anchor };

export class SettledReadUse {
  private anchor: Anchor | undefined;
  private reads = new Map<string, Read | null>();
  private window: Window | undefined;
  private readonly witnesses: Witness[] = [];
  private readonly replays = new Set<number>();
  private readonly descendsFrom: AncestorCheck;

  constructor(descendsFrom: AncestorCheck) {
    this.descendsFrom = descendsFrom;
  }

  begin(node: Node, parentRecordId?: string): void {
    if (node.operation === Operation.Mutate && !this.window) {
      this.window = {
        before: this.anchor,
        reads: this.reads,
        write: node,
        parentRecordId,
      };
      this.anchor = undefined;
      this.reads = new Map();
      return;
    }
    if (
      node.operation !== Operation.Read &&
      node.operation !== Operation.Lookup &&
      node.operation !== Operation.Status
    ) {
      this.cut();
    }
  }

  cut(): void {
    this.anchor = undefined;
    this.window = undefined;
    this.reads.clear();
  }

  replay(node: Node): void {
    this.replays.add(node.index);
  }

  read(
    node: Node,
    path: string,
    result: ResultRecord,
    ownerRecordId?: string,
    parentRecordId?: string
  ): void {
    const previous = this.anchor?.node;
    if (
      previous?.resultLine === undefined ||
      previous.turn !== node.turn ||
      previous.resultLine >= node.line ||
      !this.descendsFrom(parentRecordId, this.anchor?.recordId) ||
      !this.descendsFrom(result.parentRecordId, ownerRecordId) ||
      node.failed
    ) {
      return;
    }
    const file = wholeRead.safeParse(result.data).data?.file;
    if (
      file &&
      file.numLines === file.totalLines &&
      stablePath(file.filePath, node.cwd) === path &&
      agreesWithDisplay(result.text, file.content, file.numLines)
    ) {
      const digest = materialDigest(file.content);
      if (digest) {
        this.reads.set(
          digest,
          this.reads.has(digest) ? null : { node, recordId: result.recordId }
        );
      }
    }
  }

  write(
    node: Node,
    submitted?: string,
    saved?: string,
    recordId?: string
  ): void {
    const window = this.window;
    this.cut();
    if (
      !(
        window?.write === node &&
        node.effect &&
        recordId &&
        saved &&
        submitted === saved
      )
    ) {
      return;
    }
    const after = { node, digest: saved, recordId };
    this.anchor = after;
    const before = window.before;
    const read = window.reads.get(saved);
    if (
      before &&
      read &&
      before.digest !== saved &&
      node.turn === read.node.turn &&
      (read.node.resultLine ?? Number.POSITIVE_INFINITY) < node.line &&
      this.descendsFrom(window.parentRecordId, read.recordId)
    ) {
      this.witnesses.push({ before, read: read.node, after });
    }
  }

  edges(nodes: readonly Node[]): Edge[] {
    if (!this.witnesses.length) {
      return [];
    }
    const owners = new Map<string, number>();
    for (const { requestId } of nodes) {
      if (requestId) {
        owners.set(requestId, (owners.get(requestId) ?? 0) + 1);
      }
    }
    return this.witnesses.flatMap(({ before, read, after }) => {
      const first = before.node.effect;
      const last = after.node.effect;
      if (
        first &&
        last &&
        artifactKey(first) === artifactKey(last) &&
        before.node.effectVerdict === EffectVerdict.Verified &&
        after.node.effectVerdict === EffectVerdict.Verified &&
        read.requestId &&
        owners.get(read.requestId) === 1 &&
        ![before.node, read, after.node].some(({ index }) =>
          this.replays.has(index)
        )
      ) {
        return [
          {
            detector: Detector.SettledReadUse,
            from: read.index,
            to: after.node.index,
            kind: EdgeKind.Fingerprint,
            weight: 1,
          },
        ];
      }
      return [];
    });
  }
}

export function completeReadPath(call: CallRecord): string | undefined {
  if (
    readTools.has(call.name.toLowerCase()) &&
    call.args.offset === undefined &&
    call.args.limit === undefined
  ) {
    return explicitFilePath(call);
  }
}

function agreesWithDisplay(
  display: string,
  body: string,
  count: number
): boolean {
  if (display === body) {
    return true;
  }
  const shown = textLines(display);
  const expected = textLines(body);
  return (
    shown.length === count &&
    expected.length === count &&
    shown.every((line, index) => {
      const match = numberedLine.exec(line)?.groups;
      return (
        Number(match?.number) === index + 1 &&
        match?.content === expected[index]
      );
    })
  );
}

function textLines(value: string): string[] {
  return value.replace(trailingNewline, "").split(lineBreak);
}

const trailingNewline = /\r?\n$/;
const lineBreak = /\r?\n/;
const numberedLine = /^[ \t]*(?<number>[1-9]\d*)(?:[ \t]*→|\t)(?<content>.*)$/;
const readTools = new Set(["read", "read_file"]);
const wholeRead = z.object({
  type: z.literal("text"),
  file: z.object({
    content: z.string().min(minimumFingerprintText),
    filePath: z.string(),
    numLines: z.number().int().positive(),
    startLine: z.literal(1),
    totalLines: z.number().int().positive(),
  }),
});
