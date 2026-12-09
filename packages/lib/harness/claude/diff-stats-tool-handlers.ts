import { z } from "zod";
import { asRecord, computeLineDelta } from "../parser-utils";

export type DiffStatsAccumulator = {
  totalAdded: number;
  totalRemoved: number;
  readonly diffFiles: Set<string>;
  readonly readContentByPath: Map<string, string>;
};

export type DiffDeltaTarget = {
  diffDelta?: { add: number; del: number };
};

type DiffStatsToolHandler = (
  acc: DiffStatsAccumulator,
  tu: DiffDeltaTarget,
  toolInput: unknown
) => void;

export const DIFF_STATS_TOOL_HANDLERS = [
  [
    "Edit",
    (acc: DiffStatsAccumulator, tu: DiffDeltaTarget, toolInput: unknown) => {
      const inp = asRecord(toolInput);
      if (typeof inp.file_path !== "string") {
        return;
      }
      const oldStr = typeof inp.old_string === "string" ? inp.old_string : null;
      const newStr = typeof inp.new_string === "string" ? inp.new_string : null;
      tu.diffDelta = computeLineDelta(oldStr, newStr);
      acc.totalAdded += tu.diffDelta.add;
      acc.totalRemoved += tu.diffDelta.del;
      acc.diffFiles.add(inp.file_path);
    },
  ],
  [
    "Write",
    (acc: DiffStatsAccumulator, tu: DiffDeltaTarget, toolInput: unknown) => {
      const inp = asRecord(toolInput);
      const writtenContent =
        typeof inp.content === "string" ? inp.content : null;
      if (typeof inp.file_path !== "string") {
        return;
      }
      const filePath = inp.file_path;
      const priorRead =
        writtenContent === null
          ? undefined
          : acc.readContentByPath.get(filePath);
      tu.diffDelta = computeLineDelta(priorRead, writtenContent);
      acc.totalAdded += tu.diffDelta.add;
      acc.totalRemoved += tu.diffDelta.del;
      acc.diffFiles.add(filePath);
      if (writtenContent !== null) {
        acc.readContentByPath.set(filePath, writtenContent);
      }
    },
  ],
  [
    "MultiEdit",
    (acc: DiffStatsAccumulator, tu: DiffDeltaTarget, toolInput: unknown) => {
      const inp = asRecord(toolInput);
      if (typeof inp.file_path !== "string") {
        return;
      }
      const edits = Array.isArray(inp.edits) ? inp.edits : [];
      let add = 0;
      let del = 0;
      for (const edit of edits) {
        const e = asRecord(edit);
        const oldStr = typeof e.old_string === "string" ? e.old_string : null;
        const newStr = typeof e.new_string === "string" ? e.new_string : null;
        const delta = computeLineDelta(oldStr, newStr);
        add += delta.add;
        del += delta.del;
      }
      tu.diffDelta = { add, del };
      acc.totalAdded += add;
      acc.totalRemoved += del;
      acc.diffFiles.add(inp.file_path);
    },
  ],
] as const satisfies ReadonlyArray<readonly [string, DiffStatsToolHandler]>;

type DiffStatsToolName = (typeof DIFF_STATS_TOOL_HANDLERS)[number][0];

const READ_LINE_NUMBER_PREFIX_RE = /^\s*\d+\t/;

const DIFF_STATS_TOOL_HANDLER_BY_NAME: ReadonlyMap<
  string,
  DiffStatsToolHandler
> = new Map(DIFF_STATS_TOOL_HANDLERS);

export const DIFF_STATS_TOOL_NAMES: ReadonlySet<string> = new Set(
  DIFF_STATS_TOOL_HANDLERS.map(([toolName]) => toolName)
);

export function createDiffStatsAccumulator(): DiffStatsAccumulator {
  return {
    totalAdded: 0,
    totalRemoved: 0,
    diffFiles: new Set<string>(),
    readContentByPath: new Map<string, string>(),
  };
}

export function applyDiffStatsToolUse(
  acc: DiffStatsAccumulator,
  toolName: string,
  toolInput: unknown
): boolean {
  const handler = DIFF_STATS_TOOL_HANDLER_BY_NAME.get(toolName);
  if (!(handler && isUsableDiffStatsToolInput(toolName, toolInput))) {
    return false;
  }
  handler(acc, {}, toolInput);
  return true;
}

export function applyDiffStatsToolUseState(
  acc: DiffStatsAccumulator,
  toolName: string,
  toolInput: unknown
): void {
  const handler = DIFF_STATS_TOOL_HANDLER_BY_NAME.get(toolName);
  if (!(handler && isUsableDiffStatsToolInput(toolName, toolInput))) {
    return;
  }
  handler(
    {
      totalAdded: 0,
      totalRemoved: 0,
      diffFiles: new Set<string>(),
      readContentByPath: acc.readContentByPath,
    },
    {},
    toolInput
  );
}

export function captureDiffStatsReadResult(
  acc: DiffStatsAccumulator,
  toolInput: unknown,
  resultText: string
): void {
  const readInput = asRecord(toolInput);
  const isPartialRead = readInput.offset != null || readInput.limit != null;
  if (typeof readInput.file_path !== "string" || isPartialRead) {
    return;
  }
  acc.readContentByPath.set(
    readInput.file_path,
    resultText
      .split("\n")
      .map((line) => line.replace(READ_LINE_NUMBER_PREFIX_RE, ""))
      .join("\n")
  );
}

const MULTI_EDIT_ENTRY_SCHEMA = z.object({
  old_string: z.string().optional(),
  new_string: z.string().optional(),
});

const DIFF_STATS_TOOL_INPUT_SCHEMA_BY_NAME: ReadonlyMap<string, z.ZodType> =
  new Map(
    Object.entries({
      Edit: z
        .object({
          file_path: z.string(),
          old_string: z.string().optional(),
          new_string: z.string().optional(),
        })
        .refine(
          (input) =>
            input.old_string !== undefined || input.new_string !== undefined
        ),
      Write: z.object({ file_path: z.string(), content: z.string() }),
      MultiEdit: z
        .object({
          file_path: z.string(),
          edits: z.array(MULTI_EDIT_ENTRY_SCHEMA).min(1),
        })
        .refine((input) =>
          input.edits.some(
            (edit) =>
              edit.old_string !== undefined || edit.new_string !== undefined
          )
        ),
    } satisfies Record<DiffStatsToolName, z.ZodType>)
  );

export function isUsableDiffStatsToolInput(
  toolName: string,
  toolInput: unknown
): boolean {
  const schema = DIFF_STATS_TOOL_INPUT_SCHEMA_BY_NAME.get(toolName);
  if (!schema) {
    return true;
  }
  return schema.safeParse(asRecord(toolInput)).success;
}
