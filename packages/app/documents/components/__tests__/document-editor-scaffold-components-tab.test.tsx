import { DocumentType } from "@repo/api/src/types/document";
import {
  PRODUCTION_STORYBOOK_BASE_URL,
  PUBLIC_STORYBOOK_BASE_URLS,
} from "@repo/api/src/types/storybook-origins";
import { StorybookStoryLocationKind } from "@repo/api/src/types/storybook-story-link";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import { DOCUMENT_COMPONENTS_TAB_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DocumentEditorScaffold } from "../document-editor-scaffold";
import { documentDetail } from "./document-shell-details-fixtures";

vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ isPending: true }),
}));
vi.mock("@repo/collaboration/client/doc-sync-room", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/collaboration/client/doc-sync-room")
  >()),
  DocSyncRoom: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => null,
}));
vi.mock("@repo/collaboration/client/scroll-to-anchor", () => ({
  scrollToAnchor: vi.fn(),
}));
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
vi.mock("../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock("../document-sessions-tab", () => ({
  DocumentSessionsTab: () => null,
}));
vi.mock("../document-shell-activity", () => ({
  DocumentShellActivity: () => null,
}));
vi.mock("../move-entity-dialog", () => ({
  MoveEntityDialog: () => null,
}));
vi.mock("../comments/document-artifact-comments-pane", () => ({
  DocumentArtifactCommentsPane: () => null,
}));
vi.mock("../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
vi.mock("../../../users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: null, isLoading: false }),
  useOrganizationUsers: () => ({ data: [] }),
}));

const LIFECYCLE_STORY_TITLE = /^lifecycle--/;
const LIFECYCLE_PICKER_NAME = /^lifecycle/;
const COMPONENTS = ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Components];
const EMBED_URL = `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=button--primary&viewMode=story`;
const LINK_OUT_URL =
  "https://prototypes-git-vibe-x.preview.stage.example/storybook/?path=%2Fstory%2Fcard--default";

function storyLinksRoute(
  links: unknown[],
  requested: URLSearchParams[]
): FixtureRoute {
  return {
    method: "GET",
    path: "/artifact-links/storybook-stories",
    respond: ({ searchParams }) => {
      requested.push(searchParams);
      return { links };
    },
  };
}

function storyLink(storyId: string, location: unknown) {
  return {
    linkId: `link-${storyId}`,
    documentId: "doc",
    storyArtifactId: `artifact-${storyId}`,
    story: { storyId },
    location,
  };
}

function renderScaffold(options: {
  flagOn: boolean;
  links: unknown[];
  type?: DocumentType;
}) {
  const requested: URLSearchParams[] = [];
  const document = documentDetail(
    options.type === undefined ? {} : { type: options.type }
  );
  render(
    <AppCoreStoryProviders
      apiRoutes={[storyLinksRoute(options.links, requested)]}
      enabledFlags={
        options.flagOn ? [DOCUMENT_COMPONENTS_TAB_FEATURE_FLAG_KEY] : []
      }
    >
      <DocumentEditorScaffold
        currentVersion={4}
        deleteDialogTitle="PRD"
        document={document}
        onVersionChange={vi.fn()}
      />
    </AppCoreStoryProviders>
  );
  return { document, requested };
}

function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), {
    button: 0,
    ctrlKey: false,
  });
}

describe("document scaffold Components tab (ISS-14805)", () => {
  it("embeds a public story and links out to a private one", async () => {
    const { document, requested } = renderScaffold({
      flagOn: true,
      links: [
        storyLink("button--primary", {
          kind: StorybookStoryLocationKind.Embed,
          url: EMBED_URL,
        }),
        storyLink("card--default", {
          kind: StorybookStoryLocationKind.LinkOut,
          url: LINK_OUT_URL,
        }),
      ],
    });

    await screen.findByRole("tab", { name: COMPONENTS });
    openTab(COMPONENTS);

    const frame = await screen.findByTitle("button--primary");
    expect(frame.getAttribute("src")).toBe(EMBED_URL);
    expect(frame.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin"
    );
    const linkOut = screen.getByRole("link", { name: "card--default" });
    expect(linkOut.getAttribute("href")).toBe(LINK_OUT_URL);
    expect(linkOut.getAttribute("target")).toBe("_blank");
    expect(requested.map((params) => params.get("documentId"))).toEqual([
      document.id,
    ]);
  });

  it("represents a linked component once and switches between its stories", async () => {
    const embed = (storyId: string) => ({
      kind: StorybookStoryLocationKind.Embed,
      url: `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=${storyId}&viewMode=story`,
    });
    renderScaffold({
      flagOn: true,
      links: [
        {
          ...storyLink("lifecycle", embed("lifecycle")),
          componentId: "lifecycle",
          stories: [
            {
              storyId: "lifecycle--in-progress",
              name: "In Progress",
              location: embed("lifecycle--in-progress"),
            },
            {
              storyId: "lifecycle--merged",
              name: "Merged",
              location: embed("lifecycle--merged"),
            },
          ],
        },
        storyLink("lifecycle--merged", embed("lifecycle--merged")),
      ],
    });

    await screen.findByRole("tab", { name: COMPONENTS });
    openTab(COMPONENTS);

    const picker = await screen.findByRole("combobox", {
      name: LIFECYCLE_PICKER_NAME,
    });
    expect(picker).toHaveAccessibleName("lifecycle In Progress");
    expect(screen.getAllByTitle(LIFECYCLE_STORY_TITLE)).toHaveLength(1);
    expect(
      screen.getByTitle("lifecycle--in-progress").getAttribute("src")
    ).toBe(embed("lifecycle--in-progress").url);

    const user = userEvent.setup();
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "Merged" }));

    expect(screen.getAllByTitle(LIFECYCLE_STORY_TITLE)).toHaveLength(1);
    expect(screen.getByTitle("lifecycle--merged").getAttribute("src")).toBe(
      embed("lifecycle--merged").url
    );
  }, 15_000);

  it("shows each build's host only on story names that repeat across builds", async () => {
    const [productionBase, secondBase] = PUBLIC_STORYBOOK_BASE_URLS;
    const embedFrom = (base: string, storyId: string) => ({
      kind: StorybookStoryLocationKind.Embed,
      url: `${base}/iframe.html?id=${storyId}&viewMode=story`,
    });
    const productionHost = new URL(productionBase).host;
    const secondHost = new URL(secondBase).host;
    renderScaffold({
      flagOn: true,
      links: [
        {
          ...storyLink("lifecycle", embedFrom(productionBase, "lifecycle")),
          componentId: "lifecycle",
          stories: [
            {
              storyId: "lifecycle--merged",
              name: "Merged",
              location: embedFrom(productionBase, "lifecycle--merged"),
            },
            {
              storyId: "lifecycle--merged",
              name: "Merged",
              location: embedFrom(secondBase, "lifecycle--merged"),
            },
            {
              storyId: "lifecycle--in-progress",
              name: "In Progress",
              location: embedFrom(productionBase, "lifecycle--in-progress"),
            },
          ],
        },
      ],
    });

    await screen.findByRole("tab", { name: COMPONENTS });
    openTab(COMPONENTS);

    const picker = await screen.findByRole("combobox", {
      name: LIFECYCLE_PICKER_NAME,
    });
    expect(picker).toHaveAccessibleName(`lifecycle Merged ${productionHost}`);

    const user = userEvent.setup();
    await user.click(picker);
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      `Merged ${productionHost}`,
      `Merged ${secondHost}`,
      "In Progress",
    ]);
  }, 15_000);

  it("draws no tab and reads nothing while the flag is off", async () => {
    const { requested } = renderScaffold({
      flagOn: false,
      links: [storyLink("button--primary", null)],
    });

    await screen.findByRole("tab", { name: "Details" });
    expect(screen.queryByRole("tab", { name: COMPONENTS })).toBeNull();
    expect(requested).toEqual([]);
  });

  it("draws no tab for a document that links no story", async () => {
    const { requested } = renderScaffold({ flagOn: true, links: [] });

    await waitFor(() => expect(requested).toHaveLength(1));
    expect(screen.queryByRole("tab", { name: COMPONENTS })).toBeNull();
  });

  it("reads nothing for a document kind a story cannot link from", async () => {
    const { requested } = renderScaffold({
      flagOn: true,
      links: [storyLink("button--primary", null)],
      type: DocumentType.Doc,
    });

    await screen.findByRole("tab", { name: "Details" });
    expect(screen.queryByRole("tab", { name: COMPONENTS })).toBeNull();
    expect(requested).toEqual([]);
  });
});
