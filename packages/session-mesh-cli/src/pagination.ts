import { z } from "zod";
import type { HandlerOutcome } from "./handler-process.js";

export const DEFAULT_MAX_PAGES = 20;

const cursor = z.string().min(1).optional();
const items = z.array(z.unknown());
const contextPage = z.looseObject({
  roster: items,
  inbox: items,
  nextRosterCursor: cursor,
  nextInboxCursor: cursor,
});

export type WalkResult =
  | {
      kind: "done";
      result: Record<string, unknown>;
      complete: boolean;
      next?: Record<string, string>;
      pages: number;
    }
  | {
      kind: "failed";
      outcome: HandlerOutcome;
      malformed: boolean;
      partial: WalkPartial | null;
    };

type WalkPartial = {
  result: Record<string, unknown>;
  next: Record<string, string>;
  pages: number;
};

export async function walkCursor(input: {
  items: string;
  maxPages: number;
  firstCursor?: string;
  fetchPage: (cursor: string | undefined) => Promise<HandlerOutcome>;
}): Promise<WalkResult> {
  const cursorPage = z.looseObject({
    [input.items]: items,
    nextCursor: cursor,
  });
  let merged: Record<string, unknown> | null = null;
  const collected: unknown[] = [];
  let next = input.firstCursor;
  let pages = 0;
  do {
    const outcome = await input.fetchPage(next);
    const body =
      outcome.kind === "result"
        ? cursorPage.safeParse(outcome.commandResult)
        : null;
    if (!body?.success) {
      return {
        kind: "failed",
        outcome,
        malformed: body !== null,
        partial: partialOf(merged, next, "cursor", pages),
      };
    }
    pages++;
    collected.push(...items.parse(body.data[input.items]));
    merged = { ...body.data, [input.items]: collected };
    next = cursor.parse(body.data.nextCursor);
  } while (next !== undefined && pages < input.maxPages);
  const { nextCursor: _ignored, ...result } = merged ?? {};
  return next === undefined
    ? { kind: "done", result, complete: true, pages }
    : { kind: "done", result, complete: false, next: { cursor: next }, pages };
}

export async function walkContext(input: {
  maxPages: number;
  first: { cursor?: string; inboxCursor?: string };
  fetchPage: (cursors: {
    cursor?: string;
    inboxCursor?: string;
  }) => Promise<HandlerOutcome>;
}): Promise<WalkResult> {
  let merged: ContextPage | null = null;
  let cursors: { cursor?: string; inboxCursor?: string } = input.first;
  const resumed = hasCursor(input.first);
  let pages = 0;
  do {
    const outcome = await input.fetchPage(cursors);
    const body =
      outcome.kind === "result"
        ? contextPage.safeParse(outcome.commandResult)
        : null;
    if (!body?.success) {
      return {
        kind: "failed",
        outcome,
        malformed: body !== null,
        partial: contextPartial(merged, cursors, pages),
      };
    }
    pages++;
    merged = mergeContext(merged, body.data, cursors, resumed);
    cursors = continuation(body.data, cursors, pages === 1 && !resumed);
  } while (hasCursor(cursors) && pages < input.maxPages);
  const {
    nextRosterCursor: _roster,
    nextInboxCursor: _inbox,
    ...result
  } = merged ?? {};
  return hasCursor(cursors)
    ? {
        kind: "done",
        result,
        complete: false,
        next: definedOnly(cursors),
        pages,
      }
    : { kind: "done", result, complete: true, pages };
}

type ContextPage = z.infer<typeof contextPage>;

function mergeContext(
  merged: ContextPage | null,
  body: ContextPage,
  asked: { cursor?: string; inboxCursor?: string },
  resumed: boolean
): ContextPage {
  if (!merged) {
    return resumed
      ? {
          ...body,
          roster: asked.cursor === undefined ? [] : body.roster,
          inbox: asked.inboxCursor === undefined ? [] : body.inbox,
        }
      : body;
  }
  if (asked.cursor !== undefined) {
    merged.roster.push(...body.roster);
  }
  if (asked.inboxCursor !== undefined) {
    merged.inbox.push(...body.inbox);
  }
  return merged;
}

function continuation(
  body: ContextPage,
  asked: { cursor?: string; inboxCursor?: string },
  firstPage: boolean
): { cursor?: string; inboxCursor?: string } {
  const roster =
    firstPage || asked.cursor !== undefined ? body.nextRosterCursor : undefined;
  const inbox =
    firstPage || asked.inboxCursor !== undefined
      ? body.nextInboxCursor
      : undefined;
  return definedOnly({ cursor: roster, inboxCursor: inbox });
}

function hasCursor(cursors: {
  cursor?: string;
  inboxCursor?: string;
}): boolean {
  return cursors.cursor !== undefined || cursors.inboxCursor !== undefined;
}

function definedOnly(
  values: Record<string, string | undefined>
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string] => entry[1] !== undefined
    )
  );
}

function partialOf(
  merged: Record<string, unknown> | null,
  next: string | undefined,
  key: string,
  pages: number
): WalkPartial | null {
  if (!merged) {
    return null;
  }
  const { nextCursor: _ignored, ...result } = merged;
  return { result, next: next === undefined ? {} : { [key]: next }, pages };
}

function contextPartial(
  merged: Record<string, unknown> | null,
  cursors: { cursor?: string; inboxCursor?: string },
  pages: number
): WalkPartial | null {
  if (!merged) {
    return null;
  }
  const {
    nextRosterCursor: _roster,
    nextInboxCursor: _inbox,
    ...result
  } = merged;
  return { result, next: definedOnly(cursors), pages };
}
