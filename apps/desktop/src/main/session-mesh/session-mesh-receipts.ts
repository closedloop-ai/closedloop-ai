import { randomUUID } from "node:crypto";
import type { SessionMeshInboxResponse } from "@repo/api/src/types/session-mesh";
import type { Ledger } from "./session-mesh-delivery-ledger.js";
import type { SessionMeshEvidenceSeed } from "./session-mesh-evidence-observer.js";

const MAX_OUTSTANDING_RECEIPTS = 500;
const RECEIPT_TTL_MS = 300_000;
const MAX_SUMMARY = 400;
const MAX_PATHS = 20;
const MAX_DELIVERED_LOCALLY = 4000;

type Message = SessionMeshInboxResponse["messages"][number]["message"];

export function mintSessionMeshReceipt(
  ledger: Ledger,
  input: {
    sourceKey: string;
    agentId: string;
    selected: readonly Message[];
    now: number;
    promptedMessageIds?: readonly string[];
    evidence?: Record<string, SessionMeshEvidenceSeed>;
  }
): string {
  for (const [key, value] of Object.entries(ledger.receipts)) {
    if (input.now - value.createdAt > RECEIPT_TTL_MS) {
      delete ledger.receipts[key];
    }
  }
  if (Object.keys(ledger.receipts).length >= MAX_OUTSTANDING_RECEIPTS) {
    throw new Error("Session Mesh outstanding receipt limit reached");
  }
  const receiptId = randomUUID();
  ledger.receipts[receiptId] = {
    sourceKey: input.sourceKey,
    agentId: input.agentId,
    messageIds: input.selected.map((message) => message.id),
    createdAt: input.now,
    summaries: Object.fromEntries(
      input.selected.map((message) => [
        message.id,
        message.summary.slice(0, MAX_SUMMARY),
      ])
    ),
    paths: Object.fromEntries(
      input.selected.map((message) => [message.id, messagePaths(message)])
    ),
    ...(input.promptedMessageIds?.length
      ? { promptedMessageIds: [...input.promptedMessageIds] }
      : {}),
    ...(input.evidence && Object.keys(input.evidence).length
      ? { evidence: { ...input.evidence } }
      : {}),
  };
  return receiptId;
}

export function takeSessionMeshReceipt(
  ledger: Ledger,
  sourceKey: string,
  key: string
): Ledger["receipts"][string] | null {
  const delivered = ledger.receipts[key];
  if (delivered?.sourceKey !== sourceKey) {
    return null;
  }
  delete ledger.receipts[key];
  return delivered;
}

export function receiptOverlapsDelivery(
  pending: Ledger["receipts"][string] | undefined,
  delivered: Ledger["receipts"][string],
  sourceKey: string
): boolean {
  return Boolean(
    pending?.agentId === delivered.agentId &&
      pending.sourceKey === sourceKey &&
      pending.messageIds.some((id) => delivered.messageIds.includes(id))
  );
}

export function rememberDeliveredLocally(
  delivered: Map<string, number>,
  key: string,
  now: number
): void {
  if (delivered.size >= MAX_DELIVERED_LOCALLY) {
    delivered.delete(delivered.keys().next().value ?? "");
  }
  delivered.set(key, now);
}

export function pruneDeliveredLocally(
  delivered: Map<string, number>,
  now: number
): void {
  for (const [key, at] of delivered) {
    if (now - at > RECEIPT_TTL_MS) {
      delivered.delete(key);
    }
  }
}

function messagePaths(message: Message): string[] {
  return Array.isArray(message.paths)
    ? message.paths
        .filter((entry): entry is string => typeof entry === "string")
        .slice(0, MAX_PATHS)
    : [];
}
