import {
  addStorageTokenCounts,
  readStorageTokenCountAlias,
} from "../../cost/token-counts.js";

export type TokenFields = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export function readCopilotUsage(
  usage: Record<string, unknown>,
  context: string
): TokenFields {
  const input = readStorageTokenCountAlias(usage, `${context}.input`, [
    "input_tokens",
    "prompt_tokens",
  ]);
  const output = addStorageTokenCounts(
    readStorageTokenCountAlias(usage, `${context}.output`, [
      "output_tokens",
      "completion_tokens",
    ]),
    readStorageTokenCountAlias(usage, `${context}.reasoning`, [
      "reasoning_tokens",
    ]),
    `${context}.output_with_reasoning`
  );
  const cacheRead = readStorageTokenCountAlias(usage, `${context}.cache_read`, [
    "cache_read_tokens",
    "cached_input_tokens",
  ]);
  const cacheWrite = readStorageTokenCountAlias(
    usage,
    `${context}.cache_write`,
    ["cache_write_tokens", "cache_creation_input_tokens"]
  );
  return { input, output, cacheRead, cacheWrite };
}

export function addTokenFields(
  target: TokenFields,
  next: TokenFields,
  context: string
): void {
  target.input = addStorageTokenCounts(
    target.input,
    next.input,
    `${context}.input`
  );
  target.output = addStorageTokenCounts(
    target.output,
    next.output,
    `${context}.output`
  );
  target.cacheRead = addStorageTokenCounts(
    target.cacheRead,
    next.cacheRead,
    `${context}.cache_read`
  );
  target.cacheWrite = addStorageTokenCounts(
    target.cacheWrite,
    next.cacheWrite,
    `${context}.cache_write`
  );
}

export function maxTokenFields(target: TokenFields, next: TokenFields): void {
  target.input = Math.max(target.input, next.input);
  target.output = Math.max(target.output, next.output);
  target.cacheRead = Math.max(target.cacheRead, next.cacheRead);
  target.cacheWrite = Math.max(target.cacheWrite, next.cacheWrite);
}

export function hasTokenFields(tokens: TokenFields): boolean {
  return Boolean(
    tokens.input || tokens.output || tokens.cacheRead || tokens.cacheWrite
  );
}
