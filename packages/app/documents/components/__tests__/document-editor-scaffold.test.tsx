import type { DocumentDetail } from "@repo/api/src/types/document";
import { describe, expect, test } from "vitest";
import {
  getLatestContentForAttachmentWarnings,
  getSelectedContentForAttachmentVisibility,
  resolveActiveRoomId,
} from "../document-editor-scaffold-helpers";

const selectedHistoricalContent = "Historical version has no inline ref.";
const savedLatestContent =
  "Saved latest content references ![diagram](attachment://latest-only-image).";

function createDocumentDetail(
  overrides: Partial<DocumentDetail> = {}
): DocumentDetail {
  const now = new Date("2026-06-12T00:00:00.000Z");

  return {
    id: "document-1",
    organizationId: "org-1",
    projectId: "project-1",
    type: "FEATURE",
    title: "Inline image feature",
    slug: "FEA-1762",
    fileName: null,
    status: "DRAFT",
    priority: "MEDIUM",
    latestVersion: 3,
    latestVersionContent: savedLatestContent,
    createdById: "user-1",
    createdBy: null,
    assigneeId: null,
    assignee: null,
    approverId: null,
    approver: null,
    repositorySnapshot: {
      createdAt: now.toISOString(),
      repositories: [],
      source: "none",
    },
    templateForType: null,
    sortOrder: null,
    createdAt: now,
    updatedAt: now,
    version: {
      id: "version-1",
      documentId: "document-1",
      version: 1,
      content: selectedHistoricalContent,
      createdById: "user-1",
      createdAt: now,
    },
    ...overrides,
  };
}

describe("getSelectedContentForAttachmentVisibility", () => {
  test("uses the SELECTED version's own body while reading history", () => {
    const document = createDocumentDetail();

    expect(
      getSelectedContentForAttachmentVisibility({
        currentVersion: 1,
        document,
        hasEditorFailed: false,
        isEditorReady: true,
        latestDraftContent: "Unsaved draft from a different selected version.",
      })
    ).toBe(selectedHistoricalContent);
    expect(
      getLatestContentForAttachmentWarnings({
        currentVersion: 1,
        document,
        isEditorReady: true,
        latestDraftContent: "Unsaved draft from a different selected version.",
      })
    ).toBe(savedLatestContent);
  });

  test("uses the live draft while the latest version is selected", () => {
    const latestDraftContent = "Draft ![new](attachment://new-image).";

    expect(
      getSelectedContentForAttachmentVisibility({
        currentVersion: 3,
        document: createDocumentDetail(),
        hasEditorFailed: false,
        isEditorReady: true,
        latestDraftContent,
      })
    ).toBe(latestDraftContent);
  });

  test("uses the selected version's saved body while the editor is loading, whatever version is selected", () => {
    for (const currentVersion of [1, 3]) {
      expect(
        getSelectedContentForAttachmentVisibility({
          currentVersion,
          document: createDocumentDetail(),
          hasEditorFailed: false,
          isEditorReady: false,
          latestDraftContent: "",
        })
      ).toBe(selectedHistoricalContent);
    }
  });

  test("hides nothing once the editor has failed, whatever version is selected", () => {
    for (const currentVersion of [1, 3]) {
      expect(
        getSelectedContentForAttachmentVisibility({
          currentVersion,
          document: createDocumentDetail(),
          hasEditorFailed: true,
          isEditorReady: false,
          latestDraftContent: "Draft ![new](attachment://new-image).",
        })
      ).toBe("");
    }
  });

  test("falls back to an empty body when the selected version has no content", () => {
    const document = createDocumentDetail();

    expect(
      getSelectedContentForAttachmentVisibility({
        currentVersion: 1,
        document: {
          ...document,
          version: { ...document.version, content: null },
        },
        hasEditorFailed: false,
        isEditorReady: true,
        latestDraftContent: "ignored",
      })
    ).toBe("");
  });
});

describe("getLatestContentForAttachmentWarnings", () => {
  test("uses saved latest-version content while a historical version is selected", () => {
    expect(
      getLatestContentForAttachmentWarnings({
        currentVersion: 1,
        document: createDocumentDetail(),
        isEditorReady: true,
        latestDraftContent: "Unsaved draft from a different selected version.",
      })
    ).toBe(savedLatestContent);
  });

  test("uses the current draft content while the latest version is selected", () => {
    const latestDraftContent =
      "Draft latest content references ![new](attachment://new-image).";

    expect(
      getLatestContentForAttachmentWarnings({
        currentVersion: 3,
        document: createDocumentDetail(),
        isEditorReady: true,
        latestDraftContent,
      })
    ).toBe(latestDraftContent);
  });

  test("uses saved latest-version content until the latest version's editor is ready", () => {
    expect(
      getLatestContentForAttachmentWarnings({
        currentVersion: 3,
        document: createDocumentDetail(),
        isEditorReady: false,
        latestDraftContent: "",
      })
    ).toBe(savedLatestContent);
  });
});

describe("resolveActiveRoomId (FEA-2404 room mount-race gate)", () => {
  const roomId = "org-1:FEA-1762";

  test("does not connect the room while the current user is still loading", () => {
    expect(
      resolveActiveRoomId({
        documentRoomId: roomId,
        isUserLoading: true,
        hasCurrentUser: false,
      })
    ).toBeNull();
  });

  test("does not connect the room when there is no current user yet", () => {
    expect(
      resolveActiveRoomId({
        documentRoomId: roomId,
        isUserLoading: false,
        hasCurrentUser: false,
      })
    ).toBeNull();
  });

  test("connects the room once the user/org context is ready", () => {
    expect(
      resolveActiveRoomId({
        documentRoomId: roomId,
        isUserLoading: false,
        hasCurrentUser: true,
      })
    ).toBe(roomId);
  });

  test("stays room-less when the artifact has no room even if ready", () => {
    expect(
      resolveActiveRoomId({
        documentRoomId: null,
        isUserLoading: false,
        hasCurrentUser: true,
      })
    ).toBeNull();
  });
});
