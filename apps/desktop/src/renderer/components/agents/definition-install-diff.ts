import type { DiffHunk } from "@closedloop-ai/design-system/components/ui/primitives/unified-diff";

const MAX_DIFF_CELLS = 4_000_000;

export function wholeFileDiffHunk(
  before: string,
  after: string
): DiffHunk | null {
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  if ((oldLines.length + 1) * (newLines.length + 1) > MAX_DIFF_CELLS) {
    return null;
  }
  return {
    oldStart: 1,
    newStart: 1,
    oldLines: oldLines.length,
    newLines: newLines.length,
    lines: diffLines(oldLines, newLines),
  };
}

function diffLines(oldLines: string[], newLines: string[]): string[] {
  const cols = newLines.length + 1;
  const lcs = lcsTable(oldLines, newLines);
  const at = (i: number, j: number) => lcs[i * cols + j] ?? 0;
  const lines: string[] = [];
  let i = 0;
  let j = 0;
  while (i < oldLines.length || j < newLines.length) {
    const oldDone = i >= oldLines.length;
    const newDone = j >= newLines.length;
    if (!(oldDone || newDone) && oldLines[i] === newLines[j]) {
      lines.push(` ${oldLines[i]}`);
      i++;
      j++;
    } else if (!oldDone && (newDone || at(i + 1, j) >= at(i, j + 1))) {
      lines.push(`-${oldLines[i]}`);
      i++;
    } else {
      lines.push(`+${newLines[j]}`);
      j++;
    }
  }
  return lines;
}

function lcsTable(oldLines: string[], newLines: string[]): Uint32Array {
  const cols = newLines.length + 1;
  const table = new Uint32Array((oldLines.length + 1) * cols);
  for (let i = oldLines.length - 1; i >= 0; i--) {
    for (let j = newLines.length - 1; j >= 0; j--) {
      table[i * cols + j] =
        oldLines[i] === newLines[j]
          ? (table[(i + 1) * cols + j + 1] ?? 0) + 1
          : Math.max(
              table[(i + 1) * cols + j] ?? 0,
              table[i * cols + j + 1] ?? 0
            );
    }
  }
  return table;
}
