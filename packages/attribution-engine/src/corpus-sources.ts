import { readdir, stat } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { Harness } from "./model.ts";
import { detectTranscriptHarness } from "./reader.ts";

export type CaptureSource = {
  bytes: number;
  harness: Harness;
  path: string;
};

type OrderedSource = CaptureSource & { born: number; inode: number };

export async function captureSources(
  roots: readonly string[],
  output?: string
): Promise<CaptureSource[]> {
  const sources = new Map<string, OrderedSource>();
  for (const root of roots) {
    for await (const source of walk(resolve(root))) {
      if (source.path === output) {
        throw new Error("Output path is one of the transcripts");
      }
      sources.set(source.path, source);
    }
  }
  return [...sources.values()].sort(
    (a, b) => a.born - b.born || a.inode - b.inode
  );
}

export function sourceSessionId(path: string, harness: Harness): string {
  const name = basename(path).replace(extension, "");
  if (harness === Harness.Codex) {
    return codexFileId.exec(name)?.[0] ?? name;
  }
  return name;
}

async function* walk(path: string): AsyncGenerator<OrderedSource> {
  const metadata = await stat(path);
  if (metadata.isDirectory()) {
    if (ignoredDirectories.has(basename(path))) {
      return;
    }
    const items = await readdir(path, { withFileTypes: true });
    for (const item of items) {
      if (item.isDirectory() || (item.isFile() && extension.test(item.name))) {
        yield* walk(join(path, item.name));
      }
    }
  } else if (metadata.isFile() && extension.test(path)) {
    const hint =
      basename(path).startsWith("rollout-") ||
      path.includes(`${sep}.codex${sep}`)
        ? Harness.Codex
        : Harness.Claude;
    const harness =
      (await detectTranscriptHarness(path, metadata.size)) ?? hint;
    yield {
      bytes: metadata.size,
      born: metadata.birthtimeMs,
      inode: metadata.ino,
      harness,
      path,
    };
  }
}

const extension = /\.jsonl(?:\.zst)?$/;
const codexFileId = /[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const ignoredDirectories = new Set(["tool-results", "file-history"]);
