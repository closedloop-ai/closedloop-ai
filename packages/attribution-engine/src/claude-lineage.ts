import { readdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import { rawLines } from "./raw-lines.ts";
import { decode } from "./transcript-fields.ts";

export type Replay = { entries: ReadonlySet<string>; parentId?: string };
type Head = { at: number; first: string; path: string };

export class ClaudeLineage {
  private readonly heads = new Map<string, Head[]>();

  async copies(path: string): Promise<Replay | undefined> {
    const absolute = resolve(path);
    const folder = dirname(absolute);
    if (basename(folder) === "subagents" || !path.endsWith(".jsonl")) {
      return;
    }
    const heads = await this.directory(folder);
    const own = heads.find((head) => head.path === absolute);
    if (!own) {
      return;
    }
    const related = heads.filter(
      (head) =>
        head.path !== path && head.first === own.first && head.at < own.at
    );
    if (!related.length) {
      return;
    }
    return compareEntries(own, related);
  }

  private async directory(folder: string): Promise<Head[]> {
    const prior = this.heads.get(folder);
    if (prior) {
      return prior;
    }
    const heads: Head[] = [];
    for (const file of await readdir(folder, { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith(".jsonl")) {
        const head = await readHead(join(folder, file.name));
        if (head) {
          heads.push(head);
        }
      }
    }
    heads.sort((a, b) => a.at - b.at);
    this.heads.set(folder, heads);
    return heads;
  }
}

async function compareEntries(
  own: Head,
  related: readonly Head[]
): Promise<Replay | undefined> {
  const owned = await entryTimes(own.path);
  const replayed = new Set<string>();
  let parent: Head | undefined;
  let sharedCount = 0;
  for (const sibling of related) {
    const shared: string[] = [];
    let latest = Number.NEGATIVE_INFINITY;
    for (const [id, time] of await entryTimes(sibling.path)) {
      if (owned.get(id) === time) {
        shared.push(id);
        latest = Math.max(latest, time);
      }
    }
    if (!shared.length || latest >= own.at) {
      continue;
    }
    for (const id of shared) {
      replayed.add(id);
    }
    if (latest >= sibling.at && shared.length > sharedCount) {
      parent = sibling;
      sharedCount = shared.length;
    }
  }
  return replayed.size
    ? {
        entries: replayed,
        parentId: parent ? basename(parent.path, ".jsonl") : undefined,
      }
    : undefined;
}

async function readHead(path: string): Promise<Head | undefined> {
  let first: string | undefined;
  let at: number | undefined;
  let seen = 0;
  try {
    for await (const line of rawLines(path)) {
      seen += 1;
      const row = record.safeParse(decode(line)).data;
      at ??= timeOf(row?.timestamp);
      if (row && (row.type === "user" || row.type === "assistant")) {
        first ??= row.uuid;
      }
      if (first && at !== undefined) {
        return { at, first, path };
      }
      if (seen >= 200) {
        return;
      }
    }
  } catch {
    return;
  }
}

async function entryTimes(path: string): Promise<Map<string, number>> {
  const entries = new Map<string, number>();
  for await (const line of rawLines(path)) {
    const row = record.safeParse(decode(line)).data;
    const time = timeOf(row?.timestamp);
    if (row?.uuid && time !== undefined && !entries.has(row.uuid)) {
      entries.set(row.uuid, time);
    }
  }
  return entries;
}

function timeOf(timestamp: string | undefined): number | undefined {
  const value = timestamp ? Date.parse(timestamp) : Number.NaN;
  return Number.isFinite(value) ? value : undefined;
}

const record = z.object({
  type: z.string(),
  uuid: z.string().optional(),
  timestamp: z.string().optional(),
});
