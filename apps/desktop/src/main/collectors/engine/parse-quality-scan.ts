import { createReadStream } from "node:fs";
import readline from "node:readline";

export type ParseQualityScan = {
  totalLines: number;
  malformedLines: number;
  lastLineMalformed: boolean;
};

export type ParsedJsonlLine = {
  line: string;
  entry: Record<string, unknown>;
};

export async function* readJsonlLinesWithQuality(
  filePath: string,
  scan: ParseQualityScan
): AsyncGenerator<ParsedJsonlLine> {
  const rl = readline.createInterface({
    input: createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  for await (const line of rl) {
    if (!line.trim()) {
      continue;
    }
    scan.totalLines++;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      scan.malformedLines++;
      scan.lastLineMalformed = true;
      continue;
    }
    scan.lastLineMalformed = false;
    yield { line, entry };
  }
}

export function createParseQualityScan(): ParseQualityScan {
  return { totalLines: 0, malformedLines: 0, lastLineMalformed: false };
}

export type ChildParseQuality = {
  totalLines: number;
  malformedLines: number;
  truncatedFinalLine: boolean;
};

export function foldChildParseQuality(
  parent: FoldTarget,
  child: ChildParseQuality
): void {
  parent.totalLines += child.totalLines;
  const childCorrupt = corruptLineCount(child);
  parent.malformedLines += childCorrupt;
  if (childCorrupt > 0) {
    parent.foldedChildMalformedLines =
      (parent.foldedChildMalformedLines ?? 0) + childCorrupt;
  }
  if (child.truncatedFinalLine) {
    parent.childTruncatedFinalLines =
      (parent.childTruncatedFinalLines ?? 0) + 1;
  }
}

export function corruptLineCount(
  quality: Pick<ChildParseQuality, "malformedLines" | "truncatedFinalLine">
): number {
  return quality.malformedLines - (quality.truncatedFinalLine ? 1 : 0);
}

type FoldTarget = Pick<ParseQualityScan, "totalLines" | "malformedLines"> & {
  childTruncatedFinalLines?: number;
  foldedChildMalformedLines?: number;
};

export function corruptibleLineCount(
  quality: Pick<ChildParseQuality, "totalLines" | "truncatedFinalLine"> & {
    childTruncatedFinalLines?: number;
  }
): number {
  return (
    quality.totalLines -
    (quality.truncatedFinalLine ? 1 : 0) -
    (quality.childTruncatedFinalLines ?? 0)
  );
}
