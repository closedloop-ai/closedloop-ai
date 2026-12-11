import { basename } from "node:path";
import type { Artifact } from "./evidence-terms.ts";
import { shellBody, shellFailed } from "./git-command.ts";
import { explicitFilePath } from "./handback-transport.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { shellDirectory, shellSegments } from "./shell-segments.ts";
import { str } from "./transcript-fields.ts";

type PullOutput = { node: number; path: string; target: Artifact };

export class BackgroundPulls {
  private readonly outputs = new Map<string, PullOutput | null>();

  clear(): void {
    this.outputs.clear();
  }

  observe(node: number, target: Artifact, result: ResultRecord): void {
    const task = str(result.data.backgroundTaskId);
    const announcement = backgroundOutput.exec(shellBody(result.text));
    const path = shellDirectory(announcement?.[2]);
    if (
      !(
        task &&
        announcement?.[1] === task &&
        path &&
        basename(path) === `${task}.output`
      )
    ) {
      return;
    }
    this.outputs.set(
      path,
      this.outputs.has(path) ? null : { node, path, target }
    );
  }

  call(record: CallRecord): PullOutput | undefined {
    if (!this.outputs.size) {
      return;
    }
    const tool = record.name.toLowerCase();
    const path = explicitFilePath(record);
    if (path) {
      if (readFiles.has(tool)) {
        return this.outputs.get(path) ?? undefined;
      }
      if (this.outputs.has(path)) {
        this.outputs.set(path, null);
      }
      return;
    }
    const command = str(record.args.command ?? record.args.cmd);
    if (!command?.includes(".output")) {
      return;
    }
    const cwd = str(record.args.workdir ?? record.args.cwd) ?? record.cwd;
    const segments = shellSegments(command, cwd);
    const read = snapshotRead(segments);
    if (read) {
      return this.outputs.get(read) ?? undefined;
    }
    for (const part of segments) {
      for (const word of part.words) {
        const candidate = shellDirectory(word.replace(redirect, ""), part.cwd);
        if (candidate && this.outputs.has(candidate)) {
          this.outputs.set(candidate, null);
        }
      }
    }
  }

  confirms(output: PullOutput, result: ResultRecord): boolean {
    const text = shellBody(result.text).trim();
    return (
      this.outputs.get(output.path) === output &&
      !result.failed &&
      !shellFailed(result) &&
      !!text &&
      !failedRead.test(text)
    );
  }
}

function snapshotRead(
  segments: ReturnType<typeof shellSegments>
): string | undefined {
  const reads = segments.filter(({ words }) => words[0] === "cat");
  const read = reads[0];
  if (!(reads.length === 1 && read?.words.length === 2)) {
    return;
  }
  if (!segments.every((part) => part === read || snapshotReadHelper(part))) {
    return;
  }
  return shellDirectory(read.words[1], read.cwd);
}

function snapshotReadHelper({
  words,
  before,
}: ReturnType<typeof shellSegments>[number]): boolean {
  const [command, argument] = words;
  if (command === "sleep") {
    return words.length === 2 && duration.test(argument ?? "");
  }
  return (
    command === "tail" &&
    before === "|" &&
    words.length === 2 &&
    tailCount.test(argument ?? "")
  );
}

const backgroundOutput =
  /^(?:Command running in background with ID: ([\w-]+)\. Output is being written to: (\/[^\r\n]+?)\. You will be notified when it completes\.)/;
const failedRead =
  /^(?:Exit code [1-9]\d*|Command timed out)\b|^(?:cat|tail):|\[exited with code [1-9]\d*\]/im;
const redirect = /^\d*>>?/;
const duration = /^\d+(?:\.\d+)?$/;
const tailCount = /^-[1-9]\d*$/;
const readFiles = new Set(["read", "read_file"]);
