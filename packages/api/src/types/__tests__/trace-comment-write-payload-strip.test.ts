import { describe, expect, it } from "vitest";
import type {
  TraceCommentDraft,
  TraceCommentReplyDraft,
  TraceCommentUpdate,
} from "../comment";
import {
  traceCommentDraftSchema,
  traceCommentReplyDraftSchema,
  traceCommentUpdateSchema,
} from "../comment";
import {
  type DocumentThreadReplyDraft,
  documentThreadReplyDraftSchema,
} from "../document-thread-reply";

const ANCHOR: TraceCommentDraft["anchor"] = {
  traceId: "trace-5608",
  turnId: "turn-001",
  row: 3,
  selectedText: "dropped",
  sourceText: "the collector dropped it",
  startOffset: 14,
  endOffset: 21,
};

const DRAFT: TraceCommentDraft = {
  anchor: ANCHOR,
  body: "the projection dropped the footprint",
  mentions: ["user-a", "user-b"],
  clientId: "local-row-91",
};

const REPLY: TraceCommentReplyDraft = {
  body: "confirmed on the desktop side too",
  mentions: ["user-c"],
  clientId: "local-row-92",
};

const UPDATE: TraceCommentUpdate = {
  body: "edited: the projection dropped the footprint",
  mentions: ["user-a"],
};

const DOCUMENT_REPLY: DocumentThreadReplyDraft = {
  body: "acknowledged on the plan",
};

describe("ISS-5608: trace comment write payloads strip untaught keys", () => {
  it("accepts each payload and returns its taught keys unchanged", () => {
    expect(traceCommentDraftSchema.parse(DRAFT)).toEqual(DRAFT);
    expect(traceCommentReplyDraftSchema.parse(REPLY)).toEqual(REPLY);
    expect(traceCommentUpdateSchema.parse(UPDATE)).toEqual(UPDATE);
    expect(documentThreadReplyDraftSchema.parse(DOCUMENT_REPLY)).toEqual(
      DOCUMENT_REPLY
    );
  });

  it("SILENTLY DROPS an untaught key rather than rejecting the write", () => {
    const untaught = { attachmentIds: ["file-1"] };

    const parsedDraft = traceCommentDraftSchema.parse({
      ...DRAFT,
      ...untaught,
    });
    expect(parsedDraft).toEqual(DRAFT);
    expect(Object.hasOwn(parsedDraft, "attachmentIds")).toBe(false);

    const parsedReply = traceCommentReplyDraftSchema.parse({
      ...REPLY,
      ...untaught,
    });
    expect(parsedReply).toEqual(REPLY);

    const parsedUpdate = traceCommentUpdateSchema.parse({
      ...UPDATE,
      ...untaught,
    });
    expect(parsedUpdate).toEqual(UPDATE);

    const parsedDocumentReply = documentThreadReplyDraftSchema.parse({
      ...DOCUMENT_REPLY,
      ...untaught,
    });
    expect(parsedDocumentReply).toEqual(DOCUMENT_REPLY);
  });

  it("keeps absent optionals OMITTED rather than materializing them", () => {
    const minimalDraft = traceCommentDraftSchema.parse({
      anchor: ANCHOR,
      body: "no optionals at all",
    });
    expect(Object.hasOwn(minimalDraft, "mentions")).toBe(false);
    expect(Object.hasOwn(minimalDraft, "clientId")).toBe(false);
    expect(Object.hasOwn(minimalDraft, "kind")).toBe(false);

    const minimalReply = traceCommentReplyDraftSchema.parse({
      body: "no optionals at all",
    });
    expect(Object.hasOwn(minimalReply, "mentions")).toBe(false);
    expect(Object.hasOwn(minimalReply, "clientId")).toBe(false);

    const minimalUpdate = traceCommentUpdateSchema.parse({
      body: "no optionals at all",
    });
    expect(Object.hasOwn(minimalUpdate, "mentions")).toBe(false);
  });
});
