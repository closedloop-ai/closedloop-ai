import { open, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  type SessionMeshPresenceInput,
  sessionMeshLabelValidator,
} from "@repo/api/src/types/session-mesh";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { ClaudeRecordType } from "@repo/lib/harness/claude/parse-claude-accumulator";
import { z } from "zod";
import { getCodexHome } from "../util/codex-home-paths.js";
import { SessionMeshGrokLabels } from "./session-mesh-grok-label.js";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";
import { transcriptPathFrom } from "./session-mesh-hook-event-fields.js";

export class SessionMeshSessionLabels {
  private readonly codexIndexPath: () => string;
  private readonly claude = new Map<string, ClaudeTranscript>();
  private readonly grok = new SessionMeshGrokLabels();
  private codexStamp: string | null = null;
  private codexNames = new Map<string, string>();
  private codexReading?: Promise<void>;
  private refreshing?: Promise<void>;

  constructor(options: { codexIndexPath?: () => string } = {}) {
    this.codexIndexPath =
      options.codexIndexPath ??
      (() => path.join(getCodexHome(), CODEX_SESSION_INDEX));
  }

  async at(
    event: SessionMeshHookEvent,
    agentId: string,
    sessionId: string
  ): Promise<string | undefined> {
    if (event.harness === SessionMeshHarness.Grok) {
      return this.grok.at(
        agentId,
        event.hookType === "SubagentStart"
          ? undefined
          : transcriptPathFrom(event)
      );
    }
    if (agentId !== `${event.harness}:${sessionId}`) {
      return;
    }
    if (event.harness === SessionMeshHarness.Codex) {
      await this.refreshCodex();
      return this.codexNames.get(sessionId);
    }
    const transcript = transcriptPathFrom(event);
    if (transcript && this.claude.get(agentId)?.path !== transcript) {
      this.rememberClaude(agentId, {
        path: transcript,
        size: null,
        absentPasses: 0,
      });
    }
    const known = this.claude.get(agentId);
    if (known && !known.reading) {
      await this.readClaude(agentId, MAX_INLINE_READ_BYTES);
    }
    return known?.label;
  }

  startRefresh(
    sessions: ReadonlyMap<string, { presence: SessionMeshPresenceInput }>
  ): void {
    this.refreshing ??= this.refresh(sessions)
      .catch(() => undefined)
      .finally(() => {
        this.refreshing = undefined;
      });
  }

  settled(): Promise<void> {
    return this.refreshing ?? Promise.resolve();
  }

  async refresh(
    sessions: ReadonlyMap<string, { presence: SessionMeshPresenceInput }>
  ): Promise<void> {
    this.prune(sessions);
    if (sessions.size === 0) {
      return;
    }
    let codexRead = false;
    let budget = MAX_REFRESH_BYTES_PER_PASS;
    for (const [agentId, session] of sessions) {
      const { harness, lineage } = session.presence;
      if (
        harness !== SessionMeshHarness.Grok &&
        agentId !== `${harness}:${lineage.sessionId ?? ""}`
      ) {
        continue;
      }
      if (harness === SessionMeshHarness.Codex && !codexRead) {
        await this.refreshCodex();
        codexRead = true;
      }
      if (harness === SessionMeshHarness.Claude) {
        budget -= await this.readClaude(agentId, budget);
      }
      const label = await this.labelOf(agentId, harness, lineage.sessionId);
      if (label !== session.presence.label) {
        session.presence = sessionMeshPresenceWithLabel(
          session.presence,
          label
        );
      }
    }
  }

  transcriptPath(agentId: string): string | undefined {
    return this.claude.get(agentId)?.path ?? this.grok.transcriptPath(agentId);
  }

  clear(): void {
    this.claude.clear();
    this.grok.clear();
    this.codexStamp = null;
    this.codexNames = new Map();
  }

  private prune(sessions: ReadonlyMap<string, unknown>): void {
    this.grok.prune(sessions);
    for (const [agentId, transcript] of this.claude) {
      if (sessions.has(agentId)) {
        transcript.absentPasses = 0;
        continue;
      }
      transcript.absentPasses += 1;
      if (transcript.absentPasses >= ABSENT_PASSES_BEFORE_FORGET) {
        this.claude.delete(agentId);
      }
    }
  }

  private rememberClaude(agentId: string, transcript: ClaudeTranscript): void {
    this.claude.delete(agentId);
    this.claude.set(agentId, transcript);
    for (const oldest of this.claude.keys()) {
      if (this.claude.size <= MAX_TRACKED_TRANSCRIPTS) {
        break;
      }
      this.claude.delete(oldest);
    }
  }

  private async readClaude(agentId: string, maxBytes: number): Promise<number> {
    const transcript = this.claude.get(agentId);
    if (!transcript) {
      return 0;
    }
    if (transcript.reading) {
      await transcript.reading;
      return 0;
    }
    const reading = readAppended(transcript, maxBytes).finally(() => {
      transcript.reading = undefined;
    });
    transcript.reading = reading;
    return await reading;
  }

  private labelOf(
    agentId: string,
    harness: SessionMeshHarness | "unknown",
    sessionId: string | undefined
  ): Promise<string | undefined> | string | undefined {
    if (harness === SessionMeshHarness.Codex) {
      return this.codexNames.get(sessionId ?? "");
    }
    return harness === SessionMeshHarness.Grok
      ? this.grok.at(agentId)
      : this.claude.get(agentId)?.label;
  }

  private refreshCodex(): Promise<void> {
    this.codexReading ??= this.readCodexIndex().finally(() => {
      this.codexReading = undefined;
    });
    return this.codexReading;
  }

  private async readCodexIndex(): Promise<void> {
    const indexPath = this.codexIndexPath();
    let stamp: string | null = null;
    try {
      const { size, mtimeMs } = await stat(indexPath);
      stamp = size <= MAX_CODEX_INDEX_BYTES ? `${size}:${mtimeMs}` : null;
    } catch {
      stamp = null;
    }
    if (stamp === this.codexStamp) {
      return;
    }
    if (stamp === null) {
      this.codexStamp = null;
      this.codexNames = new Map();
      return;
    }
    try {
      this.codexNames = parseCodexSessionIndex(
        await readFile(indexPath, "utf8")
      );
      this.codexStamp = stamp;
    } catch {
      this.codexStamp = null;
    }
  }
}

export function lastClaudeCustomTitle(text: string): string | null | undefined {
  let title: string | null | undefined;
  for (const line of text.split("\n")) {
    if (!line.includes(CUSTOM_TITLE_MARKER)) {
      continue;
    }
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const parsed = customTitleRecord.safeParse(record);
    if (parsed.success) {
      title = usableLabel(parsed.data.customTitle);
    }
  }
  return title;
}

export function parseCodexSessionIndex(text: string): Map<string, string> {
  const newest = new Map<string, { name: string | null; updatedAt: number }>();
  for (const line of text.split("\n")) {
    if (!line.trim()) {
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const parsed = codexIndexLine.safeParse(raw);
    if (!parsed.success) {
      continue;
    }
    const updatedAt = Date.parse(parsed.data.updated_at);
    const current = newest.get(parsed.data.id);
    if (Number.isNaN(updatedAt) || (current && updatedAt < current.updatedAt)) {
      continue;
    }
    newest.set(parsed.data.id, {
      name: usableLabel(parsed.data.thread_name),
      updatedAt,
    });
  }
  const names = new Map<string, string>();
  for (const [id, entry] of newest) {
    if (entry.name !== null) {
      names.set(id, entry.name);
    }
  }
  return names;
}

type ClaudeTranscript = {
  path: string;
  size: number | null;
  absentPasses: number;
  reading?: Promise<number>;
  label?: string;
};

function sessionMeshPresenceWithLabel(
  presence: SessionMeshPresenceInput,
  label: string | undefined
): SessionMeshPresenceInput {
  const { label: _previous, ...rest } = presence;
  return label === undefined ? rest : { ...rest, label };
}

function usableLabel(value: unknown): string | null {
  const parsed = sessionMeshLabelValidator.safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function readAppended(
  transcript: ClaudeTranscript,
  maxBytes: number
): Promise<number> {
  try {
    const { size } = await stat(transcript.path);
    const read = transcript.size;
    const unknown = read === null || size < read;
    if (unknown || size - read > MAX_APPEND_BYTES) {
      const cost = Math.min(size, MAX_FIRST_SIGHT_BYTES);
      if (cost > maxBytes) {
        return 0;
      }
      const found = await lastTitleBefore(transcript.path, size);
      if (unknown || found.title !== undefined) {
        transcript.label = found.title ?? undefined;
      }
      transcript.size = found.readTo;
      return cost;
    }
    if (size > read) {
      const cost = size - read;
      if (cost > maxBytes) {
        return 0;
      }
      const chunk = await readRange(transcript.path, read, size);
      const complete = chunk.lastIndexOf(NEWLINE_BYTE) + 1;
      const title = titleIn(chunk.subarray(0, complete));
      if (title !== undefined) {
        transcript.label = title ?? undefined;
      }
      transcript.size = read + complete;
      return cost;
    }
  } catch {}
  return 0;
}

function titleIn(bytes: Buffer): string | null | undefined {
  return bytes.includes(CUSTOM_TITLE_MARKER_BYTES)
    ? lastClaudeCustomTitle(bytes.toString("utf8"))
    : undefined;
}

async function lastTitleBefore(
  file: string,
  size: number
): Promise<{ title: string | null | undefined; readTo: number }> {
  let readTo = size;
  let end = size;
  let carry = Buffer.alloc(0);
  const floor = Math.max(0, size - MAX_FIRST_SIGHT_BYTES);
  while (end > floor) {
    const start = Math.max(floor, end - FIRST_SIGHT_CHUNK_BYTES);
    const chunk = Buffer.concat([await readRange(file, start, end), carry]);
    let from = 0;
    let to = chunk.length;
    if (end === size) {
      to = chunk.lastIndexOf(NEWLINE_BYTE) + 1;
      readTo = start + to;
    }
    if (start > 0) {
      from = chunk.indexOf(NEWLINE_BYTE) + 1;
      const cut = chunk.subarray(0, from === 0 ? to : from);
      carry = cut.length <= MAX_CARRIED_LINE_BYTES ? cut : Buffer.alloc(0);
      if (from === 0) {
        end = start;
        continue;
      }
    }
    const title = titleIn(chunk.subarray(from, to));
    if (title !== undefined) {
      return { title, readTo };
    }
    end = start;
  }
  return { title: undefined, readTo };
}

async function readRange(
  file: string,
  start: number,
  end: number
): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(end - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

const CODEX_SESSION_INDEX = "session_index.jsonl";
const CUSTOM_TITLE_MARKER = `"${ClaudeRecordType.CustomTitle}"`;
const CUSTOM_TITLE_MARKER_BYTES = Buffer.from(CUSTOM_TITLE_MARKER, "utf8");
const NEWLINE_BYTE = 0x0a;
const FIRST_SIGHT_CHUNK_BYTES = 1024 * 1024;
const MAX_FIRST_SIGHT_BYTES = 64 * 1024 * 1024;
const MAX_CARRIED_LINE_BYTES = 64 * 1024;
const MAX_APPEND_BYTES = 8 * 1024 * 1024;
const MAX_CODEX_INDEX_BYTES = 16 * 1024 * 1024;
const MAX_INLINE_READ_BYTES = 1024 * 1024;
const MAX_REFRESH_BYTES_PER_PASS = 256 * 1024 * 1024;
const MAX_TRACKED_TRANSCRIPTS = 500;
const ABSENT_PASSES_BEFORE_FORGET = 2;

const customTitleRecord = z.object({
  type: z.literal(ClaudeRecordType.CustomTitle),
  customTitle: z.unknown(),
});
const codexIndexLine = z.object({
  id: z.string().min(1),
  thread_name: z.unknown(),
  updated_at: z.string(),
});
