import { MAX_SEARCH_BODY_CHARS } from "@repo/api/src/types/search";
import { z } from "zod";

const textContentBlockSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
});

const messageEnvelopeSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.union([z.string(), z.array(z.unknown())]),
});

const claudeTurnSchema = z.object({
  type: z.enum(["user", "assistant"]),
  message: messageEnvelopeSchema,
});

const codexTextContentBlockSchema = z.object({
  type: z.enum(["input_text", "output_text"]),
  text: z.string(),
});

const codexResponseItemSchema = z.object({
  type: z.literal("response_item"),
  payload: z.object({
    type: z.literal("message"),
    role: z.enum(["user", "assistant"]),
    content: z.array(z.unknown()),
  }),
});

export function extractTranscriptSearchText(
  raw: string,
  maxChars: number = MAX_SEARCH_BODY_CHARS
): string | null {
  const parts: string[] = [];
  let total = 0;

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const text = turnText(trimmed);
    if (text === null || text.length === 0) {
      continue;
    }
    parts.push(text);
    total += text.length + 1;
    if (total >= maxChars) {
      break;
    }
  }

  if (parts.length === 0) {
    return null;
  }
  const joined = parts.join("\n").trim();
  if (joined.length === 0) {
    return null;
  }
  return joined.length <= maxChars ? joined : joined.slice(0, maxChars);
}

function turnText(line: string): string | null {
  const parsed = safeParseJson(line);
  if (parsed === null) {
    return null;
  }
  const claudeTurn = claudeTurnSchema.safeParse(parsed);
  if (claudeTurn.success) {
    return messageText(claudeTurn.data.message.content);
  }
  const codexTurn = codexResponseItemSchema.safeParse(parsed);
  if (codexTurn.success) {
    return codexMessageText(codexTurn.data.payload.content);
  }
  return null;
}

function messageText(content: string | unknown[]): string | null {
  if (typeof content === "string") {
    const trimmed = content.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  const texts: string[] = [];
  for (const block of content) {
    const parsed = textContentBlockSchema.safeParse(block);
    if (parsed.success) {
      const trimmed = parsed.data.text.trim();
      if (trimmed.length > 0) {
        texts.push(trimmed);
      }
    }
  }
  return texts.length > 0 ? texts.join("\n") : null;
}

function codexMessageText(content: unknown[]): string | null {
  const texts: string[] = [];
  for (const block of content) {
    const parsed = codexTextContentBlockSchema.safeParse(block);
    if (parsed.success) {
      const trimmed = parsed.data.text.trim();
      if (trimmed.length > 0) {
        texts.push(trimmed);
      }
    }
  }
  return texts.length > 0 ? texts.join("\n") : null;
}

function safeParseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
