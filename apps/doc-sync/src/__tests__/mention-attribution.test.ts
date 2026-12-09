import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { LiveblocksSchemaName } from "@repo/document-schema/liveblocks";
import { DocSyncMentionKind } from "@repo/realtime-contract/doc-sync-internal";
import { describe, expect, it } from "vitest";
import { Doc, XmlElement } from "yjs";
import {
  attributedMentions,
  createMentionAttribution,
} from "../callbacks/mention-attribution";

const NAME = "org:artifact:DOC-1";
function add(document: Doc, id: string) {
  const node = new XmlElement(LiveblocksSchemaName.Mention);
  node.setAttribute("id", id);
  document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD).push([node]);
}
function changed(document: Doc, userId: string) {
  const context = { userId, orgId: "org", tokenIssuedAt: 1 };
  return {
    documentName: NAME,
    document,
    context,
    transactionOrigin: { source: "connection", connection: { context } },
  } as never;
}

describe("server-observed document mention attribution", () => {
  it("leaves loaded legacy mentions silent and attributes separate insertions to their authenticated editors", () => {
    const document = new Doc();
    const attribution = createMentionAttribution();
    add(document, "legacy");
    attribution.loaded(NAME, document);
    add(document, "recipient-a");
    attribution.changed(changed(document, "actor-a"));
    add(document, "recipient-b");
    attribution.changed(changed(document, "actor-b"));
    const mentions = ["legacy", "recipient-a", "recipient-b"].map((id) => ({
      kind: DocSyncMentionKind.User,
      id,
    }));
    expect(
      attributedMentions(mentions, attribution.take(NAME), [
        "actor-b",
        "actor-a",
      ])
    ).toEqual([
      mentions[0],
      { ...mentions[1], actorIndex: 1 },
      { ...mentions[2], actorIndex: 0 },
    ]);
    attribution.changed(changed(document, "actor-c"));
    expect(attribution.take(NAME).size).toBe(0);
    document.destroy();
  });

  it("does not guess authors for internal or old-client snapshot updates", () => {
    const document = new Doc();
    const attribution = createMentionAttribution();
    attribution.loaded(NAME, document);
    add(document, "recipient");
    attribution.changed({
      documentName: NAME,
      document,
      context: {},
      transactionOrigin: { source: "local" },
    } as never);
    attribution.changed(changed(document, "next-editor"));
    expect(attribution.take(NAME).size).toBe(0);
    document.destroy();
  });

  it("does not reclassify a mention beyond the callback prefix when earlier mentions disappear", () => {
    const document = new Doc();
    const attribution = createMentionAttribution();
    for (let index = 0; index < 501; index++) {
      add(document, `u-${index}`);
    }
    attribution.loaded(NAME, document);
    document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD).delete(0, 1);
    attribution.changed(changed(document, "actor"));
    expect(attribution.take(NAME).size).toBe(0);
    document.destroy();
  });
});

describe("take and attributedMentions edges", () => {
  it("takes nothing for a document that was never loaded or changed", () => {
    expect(createMentionAttribution().take("org:artifact:UNKNOWN").size).toBe(
      0
    );
  });

  it("never attributes a group mention, even when a user mention shares its id", () => {
    const group = { kind: DocSyncMentionKind.Group, id: "shared-id" };
    const user = { kind: DocSyncMentionKind.User, id: "shared-id" };

    expect(
      attributedMentions([group, user], new Map([["shared-id", "actor"]]), [
        "actor",
      ])
    ).toEqual([group, { ...user, actorIndex: 0 }]);
  });
});
