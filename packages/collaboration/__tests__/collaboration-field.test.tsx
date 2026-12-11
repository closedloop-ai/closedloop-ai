import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { describe, expect, it } from "vitest";

/**
 * The `XmlFragment` `@liveblocks/react-tiptap` 3.24.5 bound the editor to by
 * default, read from the SDK before it was removed (ISS-14087). Stored
 * documents live under it, so the literal is the contract.
 */
const STORED_FRAGMENT_FIELD = "default";

describe("DOCUMENT_FRAGMENT_FIELD", () => {
  it("is the fragment stored documents were written under", () => {
    expect(DOCUMENT_FRAGMENT_FIELD).toBe(STORED_FRAGMENT_FIELD);
  });
});
