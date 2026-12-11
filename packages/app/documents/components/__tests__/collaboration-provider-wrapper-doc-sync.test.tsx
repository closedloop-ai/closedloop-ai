import { CollaborationProviderWrapper } from "@repo/app/documents/components/collaboration-provider-wrapper";
import { MAX_MENTION_SUGGESTIONS } from "@repo/app/shared/components/mention-suggestion-list";
import {
  type DocSyncConfig,
  DocSyncConfigContext,
} from "@repo/collaboration/client/doc-sync-config";
import { getConsistentColor } from "@repo/collaboration/shared/user-colors";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { DOC_SYNC_TOKEN_PATH } from "@repo/realtime-contract/protocol";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useContext } from "react";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

const postMock = vi.fn();

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({
    data: { id: "user-1", organizationId: "org-1" },
    isLoading: false,
  }),
  useOrganizationUsers: () => ({
    data: [
      {
        id: "user-2",
        firstName: "Grace",
        lastName: "Hopper",
        email: "grace@example.com",
        avatarUrl: "https://img.example/g.png",
        active: true,
      },
      {
        id: "user-3",
        firstName: null,
        lastName: null,
        email: "nameless@example.com",
        avatarUrl: null,
        active: true,
      },
    ],
  }),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ post: postMock }),
}));

const ROOM = generateDocumentRoomId("org-1", "PRD-1");
const GRACE_ROW = /Grace Hopper/;
const NAMELESS_ROW = /nameless@example\.com/;

describe("CollaborationProviderWrapper doc-sync config", () => {
  beforeEach(() => {
    postMock.mockReset();
  });

  test("mints a doc-sync token for the room it is asked about", async () => {
    const issued = {
      token: "signed",
      expiresAt: 1_800_000_000_000,
      url: "wss://doc-sync.example",
    };
    postMock.mockResolvedValue(issued);

    await expect(renderConfig().fetchToken(ROOM)).resolves.toEqual(issued);
    expect(postMock).toHaveBeenCalledWith(DOC_SYNC_TOKEN_PATH, { room: ROOM });
  });

  test("passes a malformed token body through to the room", async () => {
    const malformed = { token: 42, expiresAt: "soon" };
    postMock.mockResolvedValue(malformed);

    await expect(renderConfig().fetchToken(ROOM)).resolves.toEqual(malformed);
  });

  test("identifies the user and resolves peers from the org user list", () => {
    const config = renderConfig();

    expect(config.self).toEqual({
      id: "user-1",
      color: getConsistentColor("user-1"),
    });
    expect(config.resolveUser("user-2")).toEqual({
      name: "Grace Hopper",
      avatarUrl: "https://img.example/g.png",
    });
    expect(config.resolveUser("user-3")).toEqual({
      name: "nameless@example.com",
      avatarUrl: undefined,
    });
    expect(config.resolveUser("user-404")).toBeUndefined();
    expect(config.mentionCandidates.map((user) => user.id)).toEqual([
      "user-2",
      "user-3",
    ]);
  });

  test("hands the body mention picker the composer's suggestion list and cap", () => {
    const config = renderConfig();
    const [first, second] = config.mentionCandidates;
    if (!(first && second)) {
      throw new Error("expected two candidates");
    }
    const scrollIntoView = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollIntoView"
    );
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    onTestFinished(() => {
      if (scrollIntoView) {
        Object.defineProperty(
          Element.prototype,
          "scrollIntoView",
          scrollIntoView
        );
      } else {
        Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      }
    });
    const container = document.createElement("div");
    document.body.append(container);
    onTestFinished(() => container.remove());

    const onActiveIndexChange = vi.fn();
    render(
      config.renderMentionSuggestions({
        suggestions: [first, second],
        activeIndex: 1,
        onActiveIndexChange,
        anchorRect: new DOMRect(40, 100, 0, 16),
        onSelect: vi.fn(),
        container,
      })
    );

    expect(config.maxMentionSuggestions).toBe(MAX_MENTION_SUGGESTIONS);
    const list = screen.getByRole("listbox");
    expect(list.parentElement).toBe(container);
    expect(
      within(list).getByRole("option", { name: GRACE_ROW })
    ).toHaveAttribute("aria-selected", "false");
    expect(
      within(list).getByRole("option", { name: NAMELESS_ROW })
    ).toHaveAttribute("aria-selected", "true");
    expect(list.style.width).toBe("288px");
    fireEvent.pointerMove(
      within(list).getByRole("option", { name: GRACE_ROW })
    );
    expect(onActiveIndexChange).toHaveBeenCalledWith(0);
  });
});

function renderConfig(): DocSyncConfig {
  const seen: { config: DocSyncConfig | null } = { config: null };
  function Probe() {
    seen.config = useContext(DocSyncConfigContext);
    return null;
  }
  render(
    <CollaborationProviderWrapper>
      <Probe />
    </CollaborationProviderWrapper>
  );
  if (!seen.config) {
    throw new Error("the wrapper provided no doc-sync config");
  }
  return seen.config;
}
