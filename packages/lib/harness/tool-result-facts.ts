import {
  OPERATION_ID_PREFIX,
  type OperationReceipt,
  parseOperationId,
} from "@repo/api/src/types/attribution-evidence";
import { operationReceiptSchema } from "@repo/api/src/types/attribution-evidence-schema";
import {
  type ClosedloopMcpToolName,
  isClosedloopMcpToolName,
} from "@repo/api/src/types/closedloop-operation-semantics";
import { ToolResultState } from "@repo/api/src/types/operation-claims";
import { buildSlugPrefixAlternation } from "@repo/api/src/types/slug-prefix";
import { z } from "zod";
import { isRecord } from "./type-guards";
import type { NormalizedToolUse } from "./types";

export type ClosedloopResultEntity = {
  id?: string;
  slug?: string;
  version?: number;
};

export type ClosedloopResultFacts = {
  isError: boolean;
  operationReceipt?: OperationReceipt;
  primaryEntity?: ClosedloopResultEntity;
  nestedSlugs: string[];
};

const CLOSEDLOOP_SERVER = "closedloop";
const CLOSEDLOOP_TOOL_PREFIX = "mcp__closedloop__";
const CLOSEDLOOP_NAMESPACE = "mcp__closedloop";
const OPERATION_ID_RE = new RegExp(
  `${OPERATION_ID_PREFIX}[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}`,
  "g"
);
const RESULT_SLUG_RE = new RegExp(
  String.raw`\b(?:${buildSlugPrefixAlternation()})-\d+\b`,
  "g"
);
const CLAUDE_PERSISTED_OUTPUT = "<persisted-output>";
const CODEX_ELISION_RE = /…\d+ tokens truncated…/;

export type ToolCallNaming = {
  name: string;
  mcpServer?: string;
  mcpMethod?: string;
  mcpNamespace?: string;
};

export function readClosedloopServerMethod(
  call: ToolCallNaming
): string | null {
  if (call.mcpServer === CLOSEDLOOP_SERVER) {
    return call.mcpMethod ?? null;
  }
  if (call.mcpNamespace === CLOSEDLOOP_NAMESPACE) {
    return call.name;
  }
  if (call.name.startsWith(CLOSEDLOOP_TOOL_PREFIX)) {
    return call.name.slice(CLOSEDLOOP_TOOL_PREFIX.length) || null;
  }
  return null;
}

export function resolveClosedloopToolName(
  call: ToolCallNaming
): ClosedloopMcpToolName | null {
  const method = readClosedloopServerMethod(call);
  if (!method) {
    return null;
  }
  if (isClosedloopMcpToolName(method)) {
    return method;
  }
  const hyphenated = method.replaceAll("_", "-");
  return isClosedloopMcpToolName(hyphenated) ? hyphenated : null;
}

export type ToolResultFacts = Pick<
  NormalizedToolUse,
  "resultState" | "closedloopResultFacts" | "shellOperationIds"
>;

export type UntypedToolResultFacts = {
  resultState: ToolResultState;
  isError: boolean;
  closedloop?: ClosedloopResultFacts;
  operationIds: string[];
};

export function recordToolResultFacts(
  toolUse: NormalizedToolUse,
  resultText: string | null | undefined,
  isError: boolean
): void {
  Object.assign(toolUse, readToolResultFacts(toolUse, resultText, isError));
}

export function readToolResultFacts(
  call: ToolCallNaming,
  resultText: string | null | undefined,
  isError: boolean
): ToolResultFacts {
  const resultState = readToolResultState(resultText, isError);
  if (resolveClosedloopToolName(call)) {
    return {
      resultState,
      closedloopResultFacts: readClosedloopResultFacts(resultText, isError),
    };
  }
  const operationIds = readShellOperationIds(resultText);
  return {
    resultState,
    ...(operationIds.length > 0 ? { shellOperationIds: operationIds } : {}),
  };
}

export function readUntypedToolResultFacts(
  resultText: string | null | undefined,
  isError: boolean
): UntypedToolResultFacts {
  const looksLikeJsonObject = resultText?.trimStart().startsWith("{") === true;
  return {
    resultState: readToolResultState(resultText, isError),
    isError,
    ...(looksLikeJsonObject
      ? { closedloop: readClosedloopResultFacts(resultText, isError) }
      : {}),
    operationIds: readShellOperationIds(resultText),
  };
}

export function selectToolResultFacts(
  call: ToolCallNaming,
  facts: UntypedToolResultFacts
): ToolResultFacts {
  if (resolveClosedloopToolName(call)) {
    return {
      resultState: facts.resultState,
      closedloopResultFacts: facts.closedloop ?? {
        isError: facts.isError,
        nestedSlugs: [],
      },
    };
  }
  return {
    resultState: facts.resultState,
    ...(facts.operationIds.length > 0
      ? { shellOperationIds: facts.operationIds }
      : {}),
  };
}

export function readToolResultState(
  resultText: string | null | undefined,
  isError: boolean
): ToolResultState {
  if (
    resultText &&
    (isPersistedToolResult(resultText) || CODEX_ELISION_RE.test(resultText))
  ) {
    return ToolResultState.SourceTruncated;
  }
  return isError ? ToolResultState.Error : ToolResultState.Present;
}

export function readClosedloopResultFacts(
  resultText: string | null | undefined,
  isError: boolean
): ClosedloopResultFacts {
  const root = parseJsonRoot(resultText);
  const operationReceipt = root ? readReceipt(root.operationReceipt) : null;
  const primaryEntity = root ? readEntity(root) : null;
  const nestedSlugs = collectSlugs(resultText ?? "", primaryEntity?.slug);
  return {
    isError,
    ...(operationReceipt ? { operationReceipt } : {}),
    ...(primaryEntity ? { primaryEntity } : {}),
    nestedSlugs,
  };
}

export function readShellOperationIds(
  resultText: string | null | undefined
): string[] {
  const ids = new Set<string>();
  for (const match of (resultText ?? "").matchAll(OPERATION_ID_RE)) {
    const receiptId = parseOperationId(match[0]);
    if (receiptId) {
      ids.add(`${OPERATION_ID_PREFIX}${receiptId}`);
    }
  }
  return [...ids];
}

function parseJsonRoot(
  text: string | null | undefined
): Record<string, unknown> | null {
  if (!text) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readReceipt(value: unknown): OperationReceipt | null {
  const receipt = operationReceiptSchema.safeParse(value).data;
  return receipt
    ? { operationId: receipt.operationId, outcome: receipt.outcome }
    : null;
}

const resultEntitySchema = z.object({
  id: z.string().optional().catch(undefined),
  slug: z.string().optional().catch(undefined),
  latestVersion: z.number().int().optional().catch(undefined),
});

function readEntity(
  root: Record<string, unknown>
): ClosedloopResultEntity | null {
  const { id, slug, latestVersion } = resultEntitySchema.parse(root);
  const entity: ClosedloopResultEntity = {
    ...(id === undefined ? {} : { id }),
    ...(slug === undefined ? {} : { slug }),
    ...(latestVersion === undefined ? {} : { version: latestVersion }),
  };
  return entity.id || entity.slug ? entity : null;
}

function collectSlugs(text: string, primarySlug: string | undefined): string[] {
  const slugs = new Set<string>();
  for (const match of text.matchAll(RESULT_SLUG_RE)) {
    if (match[0] !== primarySlug) {
      slugs.add(match[0]);
    }
  }
  return [...slugs];
}

export function isPersistedToolResult(resultText: string): boolean {
  return resultText.trimStart().startsWith(CLAUDE_PERSISTED_OUTPUT);
}
