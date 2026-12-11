import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GROK_SESSION_COLLECTION_FLAG_KEY } from "@repo/api/src/types/grok-session-collection-flag";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";

export type Json = Record<string, unknown>;

export const SESSION_ID = "0192f0a0-0000-7000-8000-000000000001";
export const CWD = "/workspace/grok-proj";
export const MODEL = "grok-code-fast-1";
export const T0 = 1_780_000_000_000;
export const ISO_T0 = new Date(T0).toISOString();
export const ISO_T5 = new Date(T0 + 5000).toISOString();

export const SUMMARY: Json = {
  info: { id: SESSION_ID, cwd: CWD },
  created_at: ISO_T0,
  updated_at: ISO_T5,
  current_model_id: MODEL,
  head_branch: "feat/x",
};

export function update(seconds: number, payload: Json): Json {
  return {
    timestamp: T0 + seconds * 1000,
    method: "session/update",
    params: { sessionId: SESSION_ID, update: payload },
  };
}

export function chunk(kind: string, text: string): Json {
  return { sessionUpdate: kind, content: { type: "text", text } };
}

export const GROUP = "%2Fworkspace%2Fgrok-proj";

export function writeSubagentMeta(
  root: string,
  parentId: string,
  subagentId: string,
  meta: Json | string
): string {
  const dir = path.join(
    root,
    "sessions",
    GROUP,
    parentId,
    "subagents",
    subagentId
  );
  mkdirSync(dir, { recursive: true });
  const metaPath = path.join(dir, "meta.json");
  writeFileSync(
    metaPath,
    typeof meta === "string" ? meta : JSON.stringify(meta)
  );
  return metaPath;
}

export type SessionFiles = {
  summary?: Json | string;
  usage?: Json;
  updates?: (Json | string)[];
  chatHistory?: Json[];
};

export function writeSession(
  root: string,
  id: string,
  { summary, usage, updates, chatHistory }: SessionFiles
): string {
  const dir = path.join(root, "sessions", GROUP, id);
  mkdirSync(dir, { recursive: true });
  if (summary !== undefined) {
    writeFileSync(
      path.join(dir, "summary.json"),
      typeof summary === "string" ? summary : JSON.stringify(summary)
    );
  }
  if (usage !== undefined) {
    writeFileSync(path.join(dir, "usage.json"), JSON.stringify(usage));
  }
  if (chatHistory !== undefined) {
    writeFileSync(
      path.join(dir, "chat_history.jsonl"),
      chatHistory.map((line) => JSON.stringify(line)).join("\n")
    );
  }
  const updatesPath = path.join(dir, "updates.jsonl");
  writeFileSync(
    updatesPath,
    (updates ?? [])
      .map((line) => (typeof line === "string" ? line : JSON.stringify(line)))
      .join("\n")
  );
  return updatesPath;
}

const FLAG_SUBJECT = "user-1";

export async function enableGrokSessionCollection(): Promise<void> {
  const store = createDesktopMainFeatureFlagAssignmentStore({
    fetchAssignment: () =>
      Promise.resolve({
        userId: FLAG_SUBJECT,
        resolved: true,
        flags: { [GROK_SESSION_COLLECTION_FLAG_KEY]: true },
      }),
    retryDelaysMs: [],
  });
  publishDesktopMainFeatureFlagAssignmentStore(store);
  await store.resolveFor(FLAG_SUBJECT);
}
