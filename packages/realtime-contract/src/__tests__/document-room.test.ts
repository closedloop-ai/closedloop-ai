import { describe, expect, it } from "vitest";

import {
  generateDocumentRoomId,
  parseDocumentRoomId,
  ROOM_NAMESPACES,
  RoomNamespace,
} from "../document-room";

describe("generateDocumentRoomId", () => {
  it("builds the immutable org:artifact:slug shape", () => {
    expect(generateDocumentRoomId("org_123", "PRD-1")).toBe(
      "org_123:artifact:PRD-1"
    );
  });

  it("round-trips through parseDocumentRoomId", () => {
    expect(
      parseDocumentRoomId(generateDocumentRoomId("org_123", "ISS-9"))
    ).toEqual({ organizationId: "org_123", slug: "ISS-9" });
  });
});

describe("parseDocumentRoomId", () => {
  it("parses the current artifact segment", () => {
    expect(parseDocumentRoomId("org_123:artifact:PRD-1")).toEqual({
      organizationId: "org_123",
      slug: "PRD-1",
    });
  });

  it("still parses the legacy document segment", () => {
    expect(parseDocumentRoomId("org_123:document:PRD-1")).toEqual({
      organizationId: "org_123",
      slug: "PRD-1",
    });
  });

  it("accepts exactly the namespaces the auth grant covers", () => {
    for (const namespace of ROOM_NAMESPACES) {
      expect(parseDocumentRoomId(`org_123:${namespace}:PRD-1`)).toEqual({
        organizationId: "org_123",
        slug: "PRD-1",
      });
    }
    expect(ROOM_NAMESPACES).toContain(RoomNamespace.Artifact);
    expect(ROOM_NAMESPACES).toContain(RoomNamespace.Document);
  });

  it("rejects an unknown middle segment", () => {
    expect(() => parseDocumentRoomId("org_123:project:PRD-1")).toThrow(
      "Invalid room ID format"
    );
  });

  it("rejects a room ID with too few segments", () => {
    expect(() => parseDocumentRoomId("org_123:artifact")).toThrow(
      "Invalid room ID format"
    );
    expect(() => parseDocumentRoomId("org_123")).toThrow(
      "Invalid room ID format"
    );
  });

  it("rejects a room ID with extra segments rather than silently truncating", () => {
    expect(() => parseDocumentRoomId("org_123:artifact:PRD-1:extra")).toThrow(
      "Invalid room ID format"
    );
  });

  it("rejects an empty room ID", () => {
    expect(() => parseDocumentRoomId("")).toThrow("Invalid room ID format");
  });

  it("preserves empty segments that satisfy the shape so callers see them as-is", () => {
    expect(parseDocumentRoomId(":artifact:PRD-1")).toEqual({
      organizationId: "",
      slug: "PRD-1",
    });
  });
});
