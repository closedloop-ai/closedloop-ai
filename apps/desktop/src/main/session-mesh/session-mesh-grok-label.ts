import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { sessionMeshLabelValidator } from "@repo/api/src/types/session-mesh";
import { z } from "zod";

const GROK_SUMMARY_FILE = "summary.json";
const MAX_SUMMARY_BYTES = 256 * 1024;
const MAX_TRACKED_SESSIONS = 500;
const ABSENT_PASSES_BEFORE_FORGET = 2;

type GrokSession = {
  transcript: string;
  absentPasses: number;
  stamp: string | null;
  label?: string;
};

export class SessionMeshGrokLabels {
  private readonly sessions = new Map<string, GrokSession>();

  async at(agentId: string, transcript?: string): Promise<string | undefined> {
    let session = this.sessions.get(agentId);
    if (transcript && session?.transcript !== transcript) {
      session = { transcript, absentPasses: 0, stamp: null };
      this.remember(agentId, session);
    }
    if (!session) {
      return;
    }
    await readSummary(session);
    return session.label;
  }

  transcriptPath(agentId: string): string | undefined {
    return this.sessions.get(agentId)?.transcript;
  }

  prune(listed: ReadonlyMap<string, unknown>): void {
    for (const [agentId, session] of this.sessions) {
      if (listed.has(agentId)) {
        session.absentPasses = 0;
        continue;
      }
      session.absentPasses += 1;
      if (session.absentPasses >= ABSENT_PASSES_BEFORE_FORGET) {
        this.sessions.delete(agentId);
      }
    }
  }

  clear(): void {
    this.sessions.clear();
  }

  private remember(agentId: string, session: GrokSession): void {
    this.sessions.delete(agentId);
    if (this.sessions.size >= MAX_TRACKED_SESSIONS) {
      this.sessions.delete(this.sessions.keys().next().value ?? "");
    }
    this.sessions.set(agentId, session);
  }
}

async function readSummary(session: GrokSession): Promise<void> {
  const file = path.join(path.dirname(session.transcript), GROK_SUMMARY_FILE);
  let stamp: string;
  try {
    const { size, mtimeMs } = await stat(file);
    if (size > MAX_SUMMARY_BYTES) {
      return;
    }
    stamp = `${size}:${mtimeMs}`;
  } catch {
    session.stamp = null;
    session.label = undefined;
    return;
  }
  if (stamp === session.stamp) {
    return;
  }
  try {
    const parsed = grokSummary.safeParse(
      JSON.parse(await readFile(file, "utf8"))
    );
    session.label =
      parsed.success && parsed.data.title_is_manual === true
        ? parsed.data.generated_title
        : undefined;
    session.stamp = stamp;
  } catch {}
}

const grokSummary = z.object({
  generated_title: sessionMeshLabelValidator.optional(),
  title_is_manual: z.boolean().optional(),
});
