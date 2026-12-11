export const MODEL = "claude-opus-4-5";

export function usage() {
  return {
    input_tokens: 100,
    output_tokens: 50,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };
}

export function assistantLine(
  uuid: string,
  requestId: string,
  messageId: string,
  content: unknown[],
  extra: Record<string, unknown> = {}
) {
  return {
    type: "assistant",
    timestamp: "2026-08-06T10:00:05.000Z",
    uuid,
    requestId,
    message: { id: messageId, model: MODEL, usage: usage(), content },
    ...extra,
  };
}

export function editBlock(id: string, filePath: string) {
  return {
    type: "tool_use",
    id,
    name: "Edit",
    input: {
      file_path: filePath,
      old_string: "alpha",
      new_string: "beta\ngamma",
    },
  };
}

export function writeBlock(
  id: string | undefined,
  filePath: string,
  content: unknown
) {
  return {
    type: "tool_use",
    ...(id === undefined ? {} : { id }),
    name: "Write",
    input: { file_path: filePath, content },
  };
}

export function malformedEditBlock(id: string, filePath: string) {
  return {
    type: "tool_use",
    id,
    name: "Edit",
    input: { file_path: filePath },
  };
}

export function skillBlock(id: string | undefined, skill: string) {
  return {
    type: "tool_use",
    ...(id === undefined ? {} : { id }),
    name: "Skill",
    input: { skill },
  };
}

export const OUTPUT_TOKENS_PER_TURN = 50;
export const INPUT_TOKENS_PER_TURN = 100;

export const OPENING_USER_LINE = {
  type: "user",
  timestamp: "2026-08-06T10:00:00.000Z",
  cwd: "/test",
};

export function parentTurn(content: unknown[]) {
  return assistantLine("u1", "req_main", "msg_main", content);
}

export const DELEGATING_ONLY_PARENT = [
  OPENING_USER_LINE,
  parentTurn([{ type: "text", text: "delegating" }]),
];
