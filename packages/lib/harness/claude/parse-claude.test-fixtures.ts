export const USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/home/me/myproject",
  message: { role: "user", content: "hello" },
});

export const ASSISTANT_LINE = JSON.stringify({
  type: "assistant",
  timestamp: "2026-07-09T12:00:01.000Z",
  message: {
    role: "assistant",
    model: "claude-opus-4",
    content: [{ type: "text", text: "hi there" }],
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_read_input_tokens: 2,
      cache_creation_input_tokens: 0,
    },
  },
});

export const BASE_USAGE = {
  input_tokens: 10,
  output_tokens: 5,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

export function assistantLine(
  overrides: Record<string, unknown> = {},
  contentOverride?: unknown[]
): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: "2026-07-09T12:00:01.000Z",
    message: {
      role: "assistant",
      model: "claude-opus-4",
      content: contentOverride ?? [{ type: "text", text: "hi" }],
      usage: BASE_USAGE,
    },
    ...overrides,
  });
}

export function userLine(
  overrides: Record<string, unknown> = {},
  contentOverride?: unknown
): string {
  return JSON.stringify({
    type: "user",
    timestamp: "2026-07-09T12:00:00.000Z",
    cwd: "/workspace/project",
    message: {
      role: "user",
      content: contentOverride ?? "hello",
    },
    ...overrides,
  });
}
