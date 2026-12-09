import { writeBody } from "./effects.ts";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import { materialDigest, minimumFingerprintText } from "./fingerprints.ts";
import { shellBody, shellFailed } from "./git-command.ts";
import { type Edge, EdgeKind, type Node, Operation } from "./graph-model.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { shellDirectory, shellSegments } from "./shell-segments.ts";
import { executableCommand } from "./tool-evidence.ts";
import { str } from "./transcript-fields.ts";

const ReadKind = { Full: "full", Numbered: "numbered" } as const;
type ReadKind = (typeof ReadKind)[keyof typeof ReadKind];
type FileRead = { path: string; kind: ReadKind };
type Source = {
  node: Node;
  path: string;
  lineDigests: readonly (string | undefined)[];
};
type Binding = { source: Source; upload: Node; artifact: Artifact };
type Use = { binding: Binding; read: Node };

export class DocumentFileUse {
  private readonly sources = new Map<string, Source | null>();
  private readonly files = new Map<string, Binding | null>();
  private readonly readings = new Map<number, string | undefined>();
  private readonly uses: Use[] = [];

  gap(): void {
    this.sources.clear();
    this.files.clear();
  }

  read(
    node: Node,
    access: FileRead | undefined,
    result: ResultRecord,
    failed: boolean
  ): void {
    if (!access) {
      return;
    }
    const text = failed || shellFailed(result) ? "" : shellBody(result.text);
    const digest = materialDigest(text);
    if (this.readings.has(node.index)) {
      if (this.readings.get(node.index) !== digest) {
        this.readings.set(node.index, undefined);
      }
      return;
    }
    this.readings.set(node.index, digest);
    if (!digest) {
      return;
    }
    if (access.kind === ReadKind.Full) {
      const previous = this.sources.get(digest);
      this.sources.set(
        digest,
        previous === undefined || previous?.path === access.path
          ? {
              node,
              path: access.path,
              lineDigests: text.split(lineBreak).map(materialDigest),
            }
          : null
      );
      return;
    }
    const binding = this.files.get(access.path);
    if (binding && matchesRead(binding.source, text)) {
      this.uses.push({ binding, read: node });
    }
  }

  upload(node: Node, submitted: string | undefined): void {
    const artifact = node.effect;
    const source = submitted ? this.sources.get(submitted) : undefined;
    if (!(artifact?.kind === ArtifactKind.Document && source)) {
      return;
    }
    const previous = this.files.get(source.path);
    if (previous === null) {
      return;
    }
    const disagrees =
      previous && artifactKey(previous.artifact) !== artifactKey(artifact);
    this.files.set(
      source.path,
      disagrees ? null : { artifact, upload: node, source }
    );
  }

  apply(edges: Edge[]): void {
    for (const { binding, read } of this.uses) {
      const { artifact, source, upload } = binding;
      if (
        upload.effect &&
        artifactKey(upload.effect) === artifactKey(artifact) &&
        this.readings.get(source.node.index) &&
        this.readings.get(read.index)
      ) {
        edges.push({
          from: read.index,
          to: upload.index,
          kind: EdgeKind.Readback,
          weight: 1,
        });
        read.target = artifact;
        read.operation = Operation.Lookup;
        edges.push({
          from: source.node.index,
          to: read.index,
          kind: EdgeKind.File,
          weight: 1,
        });
      }
    }
  }
}

export function documentFileRead(
  record: CallRecord,
  operation: Operation
): FileRead | undefined {
  if (operation !== Operation.Shell) {
    return;
  }
  const command = executableCommand(record.args.command ?? record.args.cmd);
  if (!documentReadCommand.test(command.trimStart())) {
    return;
  }
  const parts = shellSegments(
    command,
    str(record.args.workdir ?? record.args.cwd) ?? record.cwd
  );
  const segment = parts[0];
  if (!(parts.length === 1 && segment?.words.length === 4)) {
    return;
  }
  const [program, flag, pattern, file] = segment.words;
  const path = shellDirectory(file, segment.cwd);
  if (!path) {
    return;
  }
  if (program === "sed" && flag === "-n" && fromFirstLine.test(pattern ?? "")) {
    return { path, kind: ReadKind.Full };
  }
  if (
    program === "rg" &&
    flag === "-n" &&
    pattern &&
    !pattern.startsWith("-")
  ) {
    return { path, kind: ReadKind.Numbered };
  }
}

export function documentVersionBody(record: CallRecord): string | undefined {
  if (versionCreation.test(record.name)) {
    return materialDigest(writeBody(record.args));
  }
}

function matchesRead(source: Source, text: string): boolean {
  const lines = text.replace(trailingBreaks, "").split(lineBreak);
  let material = 0;
  let previous = 0;
  for (const line of lines) {
    const match = numberedLine.exec(line);
    if (!(match?.[1] && match[2])) {
      return false;
    }
    const number = Number(match[1]);
    const index = number - 1;
    if (
      number <= previous ||
      materialDigest(match[2]) !== source.lineDigests[index]
    ) {
      return false;
    }
    material += match[2].length;
    previous = number;
  }
  return material >= minimumFingerprintText;
}

const documentReadCommand = /^(?:sed|rg)\s/;
const fromFirstLine = /^1,[1-9]\d*p$/;
const versionCreation = /(?:^|__)create[-_]document[-_]version$/i;
const lineBreak = /\r?\n/;
const trailingBreaks = /(?:\r?\n)+$/;
const numberedLine = /^([1-9]\d*):(.*)$/;
