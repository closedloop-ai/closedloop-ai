import { createHash } from "node:crypto";
import { EffectVerdict } from "./effects.ts";
import {
  type Artifact,
  ArtifactKind,
  artifactKey,
  directObjectNames,
} from "./evidence-terms.ts";
import { materialDigest } from "./fingerprints.ts";
import { type Node, Operation } from "./graph-model.ts";
import type { LinkMix } from "./launch-routing.ts";
import {
  type CallRecord,
  type ContextRecord,
  Harness,
  type ResultRecord,
  type UsageRecord,
} from "./model.ts";
import {
  documentMaterial,
  isMergedResult,
  type MaterialCall,
  type MaterialReceipt,
  type MaterialUse,
  materialCall,
  ReportMaterial,
} from "./report-material.ts";
import { ChildPromptUse, type PromptMix } from "./rules/child-prompt-use.ts";
import { CompletedTurnUse } from "./rules/completed-turn-use.ts";
import { Detector } from "./rules/detectors.ts";
import { weightConsumers } from "./rules/disputed.ts";
import {
  SavedDocumentMaterial,
  type MaterialWrite as Write,
} from "./rules/saved-document-material.ts";

export type HandbackUse = {
  digest: string;
  mix: LinkMix;
  node: number;
  uniqueWorkerRequired?: true;
};

export type HandbackEvidence = {
  finalReplies: [number, string][];
  handbackUse: HandbackUse[];
  materialUses?: MaterialUse[];
  materialReceipts?: MaterialReceipt[];
  materialReadbacks?: number[];
  mergeChecks?: number[];
  statusCalls?: number[];
  launchPrompts?: [number, string][];
  promptUse?: [number, PromptMix][];
};

type Delivery = {
  bodyDigest?: string;
  digest: string;
  epoch: number;
  line: number;
  names: ReadonlySet<string>;
  objectNames: ReadonlySet<string>;
  previousWrites: ReadonlyMap<string, Write[]>;
  node: Node;
  recordId?: string;
};

type Consumer = { artifact: Artifact; index: number };
type Redirect = { node: Node; recordId?: string };
type BranchPath = { root: string; tip: string; ancestors: ReadonlySet<string> };
const Sight = {
  Independent: "independent",
  Write: "write",
  Reply: "reply",
} as const;
type Sight = (typeof Sight)[keyof typeof Sight];

export class HandbackTrace {
  private readonly harness: Harness;
  private readonly reports = new ReportMaterial();
  private readonly reportCalls = new Map<number, MaterialCall>();
  private readonly replayed = new Set<number>();
  private readonly materialParents = new Map<string, string>();
  private readonly materialCallParents = new Map<number, string>();
  private readonly completedTurn: CompletedTurnUse | undefined;
  private readonly savedReplies: SavedDocumentMaterial | undefined;
  private readonly promptUse: ChildPromptUse | undefined;
  private readonly savedMaterial: SavedDocumentMaterial | undefined;
  private readonly parents = new Map<string, string | null>();
  private readonly conflictingRecords = new Set<string>();
  private readonly seen = new Map<string, Sight>();
  private readonly replyOrigins = new Map<string, Set<string> | null>();
  private readonly active = new Map<string, Delivery[]>();
  private readonly readers = new Map<string, number[]>();
  private readonly redirected = new Map<string, Redirect | null>();
  private readonly deliveries: Delivery[] = [];
  private readonly writes: Write[] = [];
  private readonly replies = new Map<number, string>();
  private epoch = 0;
  private process = -1;

  constructor(harness: Harness, detectors: readonly Detector[]) {
    this.harness = harness;
    if (
      harness === Harness.Claude &&
      detectors.includes(Detector.CompletedTurnUse)
    ) {
      this.completedTurn = new CompletedTurnUse();
    }
    if (
      harness === Harness.Claude &&
      detectors.includes(Detector.SavedReplyUse)
    ) {
      this.savedReplies = new SavedDocumentMaterial();
    }
    if (
      harness === Harness.Claude &&
      detectors.includes(Detector.ChildPromptUse)
    ) {
      this.promptUse = new ChildPromptUse();
    }
    this.savedMaterial =
      this.savedReplies ??
      (this.promptUse ? new SavedDocumentMaterial() : undefined);
  }

  start(): void {
    this.process += 1;
    this.cut();
  }

  cut(humanTurn = false): void {
    this.completedTurn?.seal(this.epoch);
    this.epoch += 1;
    this.active.clear();
    this.reports.clear();
    this.reportCalls.clear();
    this.materialCallParents.clear();
    this.redirected.clear();
    if (humanTurn) {
      this.completedTurn?.open(this.epoch);
    }
  }

  remember(names: readonly string[], independent = true): void {
    for (const name of names) {
      if (independent) {
        this.seen.set(name, Sight.Independent);
      } else if (!this.seen.has(name)) {
        this.seen.set(name, Sight.Write);
      }
    }
  }

  context(record: ContextRecord): void {
    if (record.materialAnchor) {
      if (record.id && record.parentRecordId) {
        this.materialParents.set(record.id, record.parentRecordId);
      }
      return;
    }
    this.parent(record.id, record.parentRecordId);
    this.completedTurn?.context(this.epoch, record);
  }

  usage(record: UsageRecord): void {
    this.parent(record.recordId, record.parentRecordId);
  }

  call(record: CallRecord, repeated: boolean): void {
    this.completedTurn?.call(this.epoch, record);
    if (!repeated) {
      this.parent(record.recordId, record.parentRecordId);
    }
  }

  answer(text: string): void {
    this.replies.set(Math.max(this.process, 0), digest(text));
  }

  awaitingAnswer(): void {
    this.replies.delete(Math.max(this.process, 0));
  }

  prompt(record: ContextRecord): void {
    this.cut(true);
    this.promptUse?.observe(Math.max(this.process, 0), this.epoch, record);
  }

  write(node: Node, record: CallRecord): string | undefined {
    this.writes.push({
      epoch: this.epoch,
      node,
      parentRecordId: record.parentRecordId,
      recordId: record.recordId,
    });
    return this.savedMaterial?.submitted(record);
  }

  saved(
    node: Node,
    submitted: string | undefined,
    saved: string | undefined,
    recordId: string | undefined
  ): void {
    this.savedMaterial?.result(node, submitted, saved, recordId);
  }

  replay(node: Node): void {
    this.replayed.add(node.index);
    this.savedMaterial?.replay(node);
    this.promptUse?.replay(node);
  }

  activity(node: Node, record: CallRecord): void {
    this.savedMaterial?.activity(this.epoch, node);
    const material = materialCall(node, record);
    if (Object.values(material).some(Boolean)) {
      if (record.parentRecordId) {
        this.materialCallParents.set(node.index, record.parentRecordId);
      }
      this.reportCalls.set(node.index, material);
    }
    if (node.operation === Operation.Launch) {
      this.promptUse?.launch(node, record);
    }
  }

  gap(): void {
    this.savedMaterial?.gap(this.epoch);
    this.savedMaterial?.gap(this.epoch + 1);
  }

  read(names: readonly string[], line: number): void {
    this.promptUse?.read(Math.max(0, this.process), this.epoch, names);
    for (const name of names) {
      if (this.active.has(name)) {
        const previous = this.readers.get(name) ?? [];
        previous.push(line);
        this.readers.set(name, previous);
      }
    }
  }

  result(record: ResultRecord): void {
    this.parent(record.recordId, record.parentRecordId);
    this.completedTurn?.result(this.epoch, record);
  }

  report(
    launch: Node,
    record: Pick<ContextRecord, "line" | "id">,
    worker: string,
    text: string,
    paidRead?: number
  ): void {
    this.reports.report(
      {
        source: launch.index,
        worker,
        paidRead,
        received: record.line,
        recordId: record.id,
      },
      text
    );
  }

  observeMaterial(node: Node, result: ResultRecord): void {
    const call = this.reportCalls.get(node.index);
    this.reportCalls.delete(node.index);
    if (!call) {
      return;
    }
    if (node.failed) {
      if (call.commentPost) {
        this.reports.recordFailedComment(node, call.commentPost, result);
      }
      return;
    }
    if (call.readback) {
      const body = documentMaterial(result);
      if (body) {
        this.reports.report(
          {
            source: node.index,
            received: result.line,
            recordId: result.recordId,
          },
          body
        );
      }
    }
    if (call.mergeCheck && isMergedResult(result)) {
      this.reports.mergeChecks.add(node.index);
    }
    if (call.statusWrite) {
      this.reports.statusCalls.add(node.index);
    }
    const visible = (
      { received, recordId }: { received: number; recordId?: string },
      sink: Node
    ) =>
      received < sink.line &&
      (this.harness === Harness.Codex ||
        this.descendsFrom(
          this.materialCallParents.get(sink.index),
          recordId,
          true
        ));
    if (call.added) {
      this.reports.consume(node, call.added, (source) => visible(source, node));
    }
    this.reports.observeReceipt(node, call, result, visible);
  }

  redirect(path: string, node: Node, record: ResultRecord): void {
    this.redirected.set(
      path,
      this.redirected.has(path) ? null : { node, recordId: record.recordId }
    );
  }

  overwrite(path: string): void {
    if (this.redirected.has(path)) {
      this.redirected.set(path, null);
    }
  }

  readRedirect(
    path: string,
    record: ResultRecord,
    names: readonly string[]
  ): boolean {
    const launch = this.redirected.get(path);
    if (
      !launch ||
      (this.harness === Harness.Claude &&
        !this.descendsFrom(record.parentRecordId, launch.recordId))
    ) {
      return false;
    }
    this.deliver(launch.node, record, names);
    return true;
  }

  deliver(node: Node, record: ResultRecord, names: readonly string[]): void {
    const objects = new Set(directObjectNames(record.text));
    const previousWrites = this.previousWriteOrigins(node, record, objects);
    const material = this.deliveryNames(record, names, previousWrites);
    this.rememberDelivery(record, names);
    if (
      !(
        material.size ||
        this.completedTurn?.matches(this.epoch, node.stepId, record.recordId)
      )
    ) {
      return;
    }
    const delivery = {
      bodyDigest: this.savedReplies ? materialDigest(record.text) : undefined,
      digest: digest(record.text),
      epoch: this.epoch,
      line: record.line,
      names: material,
      objectNames: objects,
      previousWrites,
      node,
      recordId: record.recordId,
    };
    this.deliveries.push(delivery);
    for (const name of material) {
      this.active.set(name, [...(this.active.get(name) ?? []), delivery]);
    }
  }

  private deliveryNames(
    record: ResultRecord,
    names: readonly string[],
    previous: ReadonlyMap<string, Write[]>
  ): Set<string> {
    const repeated = names.some((name) => this.seen.get(name) === Sight.Reply);
    const branch = repeated
      ? this.branchPath(record.parentRecordId)
      : undefined;
    return new Set(
      names.filter((name) => {
        const source = this.seen.get(name);
        return (
          !source ||
          previous.has(name) ||
          (source === Sight.Reply &&
            branch &&
            this.separateOrigins(branch, record.line, name))
        );
      })
    );
  }

  private rememberDelivery(
    record: ResultRecord,
    names: readonly string[]
  ): void {
    if (this.harness !== Harness.Claude) {
      this.remember(names);
      return;
    }
    for (const name of names) {
      if (this.seen.get(name) === Sight.Independent) {
        continue;
      }
      this.seen.set(name, Sight.Reply);
      const previous = this.replyOrigins.get(name);
      if (!record.recordId || previous === null) {
        this.replyOrigins.set(name, null);
      } else if (previous) {
        previous.add(record.recordId);
      } else {
        this.replyOrigins.set(name, new Set([record.recordId]));
      }
    }
  }

  private separateOrigins(
    branch: BranchPath,
    line: number,
    name: string
  ): boolean {
    const previous = this.replyOrigins.get(name);
    if (!previous?.size) {
      return false;
    }
    for (const id of previous) {
      if (!this.separate(branch, id)) {
        return false;
      }
    }
    return this.writes.every(({ node, recordId }) => {
      const mentioned =
        node.evidence.names.includes(name) ||
        node.produces.names.includes(name);
      return node.line >= line || !mentioned || this.separate(branch, recordId);
    });
  }

  private separate(branch: BranchPath, origin: string | undefined): boolean {
    if (!origin || branch.ancestors.has(origin)) {
      return false;
    }
    const earlier = this.branchPath(origin);
    return earlier?.root === branch.root && !earlier.ancestors.has(branch.tip);
  }

  private branchPath(tip: string | undefined): BranchPath | undefined {
    if (!tip) {
      return;
    }
    const ancestors = new Set<string>();
    let node: string | undefined = tip;
    while (node && !ancestors.has(node) && !this.conflictingRecords.has(node)) {
      ancestors.add(node);
      const parent = this.parents.get(node);
      if (parent === null) {
        return { root: node, tip, ancestors };
      }
      node = parent;
    }
  }

  private previousWriteOrigins(
    launch: Node,
    record: ResultRecord,
    objects: ReadonlySet<string>
  ): Map<string, Write[]> {
    const origins = new Map<string, Write[]>();
    for (const name of objects) {
      if (this.seen.get(name) === Sight.Write) {
        const preceding = this.writes.filter(
          ({ node }) =>
            node.line < record.line &&
            (node.evidence.names.includes(name) ||
              node.produces.names.includes(name))
        );
        if (
          preceding.length &&
          preceding.every((write) =>
            this.reusableEarlierWrite(launch, record, write, name)
          )
        ) {
          origins.set(name, preceding);
        }
      }
    }
    return origins;
  }

  private reusableEarlierWrite(
    launch: Node,
    record: ResultRecord,
    write: Write,
    name: string
  ): boolean {
    return Boolean(
      write.epoch === this.epoch &&
        write.node.turn === launch.turn &&
        write.node.effect &&
        write.node.resultLine !== undefined &&
        write.node.resultLine < launch.line &&
        write.node.committedObjectNames?.includes(name) &&
        (this.harness === Harness.Codex ||
          this.descendsFrom(record.parentRecordId, write.recordId))
    );
  }

  finish(): HandbackEvidence {
    const postings = new Map<string, Write[]>();
    for (const write of this.writes) {
      for (const name of write.node.committedNames ?? []) {
        const previous = postings.get(name) ?? [];
        previous.push(write);
        postings.set(name, previous);
      }
    }
    return {
      finalReplies: [...this.replies],
      materialUses: this.reports.uses.filter(
        ({ source, sink }) =>
          !(this.replayed.has(source) || this.replayed.has(sink))
      ),
      materialReceipts: this.reports.receipts.filter(
        ({ node, witness }) =>
          !this.replayed.has(node) &&
          (witness === undefined || !this.replayed.has(witness))
      ),
      materialReadbacks: this.unreplayed(this.reports.readbacks),
      mergeChecks: this.unreplayed(this.reports.mergeChecks),
      statusCalls: this.unreplayed(this.reports.statusCalls),
      handbackUse: this.deliveries.flatMap((delivery) => {
        const use = this.provedUse(delivery, postings);
        return delivery.names.size || use.mix.known ? [use] : [];
      }),
      launchPrompts: this.promptUse?.launchDigests(),
      promptUse:
        this.savedMaterial &&
        this.promptUse?.mixes(this.savedMaterial, this.writes, (from, to) =>
          this.descendsFrom(from, to)
        ),
    };
  }

  private unreplayed(nodes: ReadonlySet<number>): number[] {
    return [...nodes].filter((node) => !this.replayed.has(node));
  }

  private provedUse(
    delivery: Delivery,
    postings: ReadonlyMap<string, Write[]>
  ): HandbackUse {
    const proved = new Map<string, Consumer>();
    for (const name of delivery.names) {
      const candidate = this.uniqueConsumer(
        delivery,
        name,
        postings.get(name) ?? []
      );
      if (candidate) {
        const key = artifactKey(candidate.artifact);
        const previous = proved.get(key);
        if (!previous || candidate.index < previous.index) {
          proved.set(key, candidate);
        }
      }
    }
    const paired = proved.size ? [] : this.pairedConsumers(delivery);
    const verified = (proved.size ? [...proved.values()] : paired).sort(
      (a, b) => a.index - b.index
    );
    const consumers = verified.map(({ artifact }) => ({
      artifact,
      proved: true,
    }));
    const items = weightConsumers(consumers);
    return {
      digest: delivery.digest,
      node: delivery.node.index,
      mix: {
        items,
        known:
          items.length > 0 ||
          (consumers.length === 0 &&
            ((delivery.names.size > 0 && this.provedOmission(delivery)) ||
              this.completedTurn?.proves(
                delivery.epoch,
                delivery.node.stepId,
                delivery.recordId,
                (from, to) => this.descendsFrom(from, to)
              ) === true)),
      },
      uniqueWorkerRequired: paired.length ? true : undefined,
    };
  }

  private pairedConsumers(delivery: Delivery): Consumer[] {
    const { bodyDigest, epoch, line } = delivery;
    if (
      !(bodyDigest && this.savedReplies) ||
      this.savedReplies.disrupted(epoch, line)
    ) {
      return [];
    }
    const objects = [...delivery.objectNames].filter(
      (name) => delivery.names.has(name) && !delivery.previousWrites.has(name)
    );
    const consumers = new Map<string, Consumer>();
    for (const write of this.writes) {
      const { node } = write;
      if (
        !this.visible(delivery, write) ||
        node.effectVerdict === EffectVerdict.Noop
      ) {
        continue;
      }
      const names = objects.filter(
        (name) =>
          node.evidence.names.includes(name) ||
          node.committedNames?.includes(name)
      );
      if (!names.length) {
        continue;
      }
      const saved = this.savedReplies.matchingRecord(node, bodyDigest);
      const artifact = node.effect;
      if (
        artifact?.kind !== ArtifactKind.Document ||
        !this.descendsFrom(saved, write.recordId) ||
        names.some((name) => this.competingRead(delivery, write, name))
      ) {
        return [];
      }
      const key = artifactKey(artifact);
      if (consumers.has(key)) {
        return [];
      }
      consumers.set(key, { artifact, index: node.index });
    }
    return consumers.size === 2 ? [...consumers.values()] : [];
  }

  private provedOmission(delivery: Delivery): boolean {
    let omitted = false;
    for (const write of this.writes) {
      if (
        !this.visible(delivery, write) ||
        write.node.effectVerdict === EffectVerdict.Noop
      ) {
        continue;
      }
      const saved = write.node.committedNames;
      if (
        !(write.node.effect && saved) ||
        saved.some((name) => delivery.names.has(name))
      ) {
        return false;
      }
      omitted ||=
        write.node.omittedNames?.some(
          (name) =>
            delivery.names.has(name) &&
            !delivery.previousWrites.has(name) &&
            !this.competingRead(delivery, write, name)
        ) ?? false;
    }
    return omitted;
  }

  private uniqueConsumer(
    delivery: Delivery,
    name: string,
    writes: readonly Write[]
  ): Consumer | undefined {
    const matches = new Map<string, Consumer>();
    const explicit = new Map<string, Consumer>();
    const suggested = delivery.objectNames.has(name);
    const earlier = delivery.previousWrites.get(name);
    if (earlier?.some(({ node }) => !node.effect)) {
      return;
    }
    for (const write of writes) {
      const artifact = write.node.effect;
      if (artifact && this.canUse(delivery, write, name)) {
        const key = artifactKey(artifact);
        if (
          earlier?.some(
            ({ node }) => node.effect && artifactKey(node.effect) === key
          )
        ) {
          continue;
        }
        const candidate = { artifact, index: write.node.index };
        if (!matches.has(key)) {
          matches.set(key, candidate);
        }
        if (
          suggested &&
          write.node.committedObjectNames?.includes(name) &&
          !explicit.has(key)
        ) {
          explicit.set(key, candidate);
        }
      }
    }
    const proof = matches.size === 1 && !earlier ? matches : explicit;
    return proof.size === 1 ? proof.values().next().value : undefined;
  }

  private canUse(delivery: Delivery, write: Write, name: string): boolean {
    return (
      this.visible(delivery, write) &&
      !this.competingRead(delivery, write, name)
    );
  }

  private competingRead(
    delivery: Delivery,
    write: Write,
    name: string
  ): boolean {
    return (
      this.readers
        .get(name)
        ?.some((line) => delivery.line < line && line < write.node.line) ??
      false
    );
  }

  private visible(delivery: Delivery, write: Write): boolean {
    return (
      delivery.epoch === write.epoch &&
      delivery.node.turn === write.node.turn &&
      delivery.line < write.node.line &&
      (this.harness === Harness.Codex ||
        this.descendsFrom(write.parentRecordId, delivery.recordId))
    );
  }

  private parent(id: string | undefined, parent: string | undefined): void {
    if (!id) {
      return;
    }
    const previous = this.parents.get(id);
    if (previous !== undefined && previous !== (parent ?? null)) {
      this.conflictingRecords.add(id);
    }
    this.parents.set(id, parent ?? null);
  }

  descendsFrom(
    from: string | undefined,
    to: string | undefined,
    material = false
  ): boolean {
    let current: string | null | undefined = from;
    for (
      let remaining =
        this.parents.size + (material ? this.materialParents.size : 0);
      current && to && remaining > 0;
      remaining -= 1
    ) {
      if (this.conflictingRecords.has(current)) {
        return false;
      }
      if (current === to) {
        return true;
      }
      const parent = this.parents.get(current);
      current =
        parent === undefined && material
          ? this.materialParents.get(current)
          : parent;
    }
    return false;
  }
}

function digest(text: string): string {
  return createHash("sha256")
    .update(text.replace(outputLabel, "").trim())
    .digest("hex");
}

const outputLabel = /^\s*Output:\s*\r?\n/i;
