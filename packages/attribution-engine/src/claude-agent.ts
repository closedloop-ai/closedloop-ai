import { readFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { z } from "zod";
import { decode } from "./transcript-fields.ts";

export type AgentIdentity = {
  id: string;
  launchId?: string;
  parentId: string;
  sessionId: string;
};

export async function claudeAgent(
  path: string
): Promise<AgentIdentity | undefined> {
  const folder = dirname(path);
  if (basename(folder) !== "subagents" || !path.endsWith(".jsonl")) {
    return;
  }
  const sessionId = basename(dirname(folder));
  const id = basename(path, ".jsonl").replace(agentPrefix, "");
  const sidecar = path.replace(transcriptSuffix, ".meta.json");
  try {
    const metadata = meta.safeParse(
      decode(await readFile(sidecar, "utf8"))
    ).data;
    return {
      id,
      sessionId,
      launchId: metadata?.toolUseId,
      parentId: metadata?.parentAgentId?.replace(agentPrefix, "") ?? sessionId,
    };
  } catch {
    return { id, sessionId, parentId: sessionId };
  }
}

const meta = z.object({
  toolUseId: z.string().min(1).optional(),
  parentAgentId: z.string().min(1).optional(),
});
const agentPrefix = /^agent-/;
const transcriptSuffix = /\.jsonl$/;
