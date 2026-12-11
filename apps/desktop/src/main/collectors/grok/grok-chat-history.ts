import fs from "node:fs";
import readline from "node:readline";
import { z } from "zod";
import type { NormalizedMessage } from "../types.js";

const ChatHistoryType = { User: "user" } as const;

const chatHistoryLineSchema = z.looseObject({
  type: z.string(),
  content: z.unknown().optional(),
  synthetic_reason: z.string().nullish(),
  prompt_index: z.number().int().nonnegative().nullish().catch(null),
});

export type GrokChatHistoryPrompt = {
  message: NormalizedMessage;
  promptIndex: number | null;
};

export type GrokChatHistoryPrompts = {
  prompts: GrokChatHistoryPrompt[];
  totalLines: number;
  malformedLines: number;
};

export async function readGrokChatHistoryPrompts(
  filePath: string
): Promise<GrokChatHistoryPrompts> {
  const result: GrokChatHistoryPrompts = {
    prompts: [],
    totalLines: 0,
    malformedLines: 0,
  };
  if (!fs.existsSync(filePath)) {
    return result;
  }
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  for await (const line of rl) {
    if (!line.trim()) {
      continue;
    }
    result.totalLines++;
    const parsed = parseLine(line);
    if (parsed === null) {
      result.malformedLines++;
      continue;
    }
    if (parsed.type === ChatHistoryType.User && !parsed.synthetic_reason) {
      result.prompts.push({
        message: {
          role: "human",
          timestamp: null,
          text: contentText(parsed.content),
        },
        promptIndex: parsed.prompt_index ?? null,
      });
    }
  }
  return result;
}

function parseLine(line: string): z.infer<typeof chatHistoryLineSchema> | null {
  try {
    const parsed = chatHistoryLineSchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function contentText(content: unknown): string | null {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return null;
  }
  const texts = content.flatMap((part: unknown) => {
    if (part && typeof part === "object" && "text" in part) {
      const { text } = part;
      return typeof text === "string" ? [text] : [];
    }
    return [];
  });
  return texts.length > 0 ? texts.join("") : null;
}
