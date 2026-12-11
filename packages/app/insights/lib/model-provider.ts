export const OTHER_MODEL_PROVIDER = "Other" as const;

export function providerOf(model: string): string {
  const id = model.toLowerCase();
  if (id.includes("claude")) {
    return "Anthropic";
  }
  if (
    id.includes("gpt") ||
    id.includes("codex") ||
    id.startsWith("o1") ||
    id.startsWith("o3")
  ) {
    return "OpenAI";
  }
  if (id.includes("gemini")) {
    return "Google";
  }
  return OTHER_MODEL_PROVIDER;
}
