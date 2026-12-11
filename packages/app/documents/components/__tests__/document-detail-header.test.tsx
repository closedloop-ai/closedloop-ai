import { ArtifactDetailContentOnly } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-content-only";
import {
  CommentsPaneToggleButton,
  CommentsPaneToggleLabel,
} from "@repo/app/shared/components/comments/comments-pane-toggle";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { artifactFavoriteKeys } from "../../hooks/artifact-favorite-keys";
import { DOCUMENTS_BREADCRUMB_LABEL } from "../../lib/document-breadcrumbs";
import { DocumentDetailActionLabel } from "../../lib/document-detail-actions";
import {
  DocumentDetailHeader,
  type DocumentDetailHeaderProps,
} from "../document-detail-header";
import {
  DOCUMENT_HEADER_ORG_DOCUMENT,
  DOCUMENT_HEADER_PROJECT_DOCUMENT,
} from "../document-detail-header-fixtures";

const MORE_OPTIONS = "More options";

type Handler = keyof Pick<
  DocumentDetailHeaderProps,
  | "onExportMarkdown"
  | "onCopyMarkdown"
  | "onRestoreVersion"
  | "onMoveToProject"
  | "onDelete"
>;

const HANDLER_BY_LABEL: ReadonlyArray<
  readonly [DocumentDetailActionLabel, Handler]
> = [
  [DocumentDetailActionLabel.ExportMarkdown, "onExportMarkdown"],
  [DocumentDetailActionLabel.CopyMarkdown, "onCopyMarkdown"],
  [DocumentDetailActionLabel.RestoreVersion, "onRestoreVersion"],
  [DocumentDetailActionLabel.MoveToProject, "onMoveToProject"],
  [DocumentDetailActionLabel.Delete, "onDelete"],
];

function renderHeader(overrides: Partial<DocumentDetailHeaderProps> = {}) {
  const props: DocumentDetailHeaderProps = {
    document: DOCUMENT_HEADER_ORG_DOCUMENT,
    isViewingHistorical: false,
    commentsToggle: null,
    onExportMarkdown: vi.fn(),
    onCopyMarkdown: vi.fn(),
    onRestoreVersion: vi.fn(),
    onMoveToProject: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
  const navigation = createMemoryNavigation({ orgSlug: "acme" });
  const view = render(
    <AppCoreStoryProviders
      navigationAdapter={navigation.adapter}
      queryData={[[artifactFavoriteKeys.list(), []]]}
    >
      <DocumentDetailHeader {...props} />
    </AppCoreStoryProviders>
  );
  const rerender = (next: Partial<DocumentDetailHeaderProps>) =>
    view.rerender(
      <AppCoreStoryProviders
        navigationAdapter={navigation.adapter}
        queryData={[[artifactFavoriteKeys.list(), []]]}
      >
        <DocumentDetailHeader {...props} {...next} />
      </AppCoreStoryProviders>
    );
  return { props, rerender };
}

async function openMenuItemNames() {
  await userEvent.click(screen.getByRole("button", { name: MORE_OPTIONS }));
  return (await screen.findAllByRole("menuitem")).map(
    (item) => item.textContent
  );
}

describe("DocumentDetailHeader", () => {
  it("links back to Documents and ends on the slug and title", () => {
    renderHeader();
    const trail = screen.getByRole("navigation", { name: "breadcrumb" });

    expect(
      within(trail).getByRole("link", { name: DOCUMENTS_BREADCRUMB_LABEL })
    ).toHaveAttribute("href", "/acme/documents");
    expect(
      within(trail).getByText("DOC-7 Release notes", {
        selector: '[aria-current="page"]',
      })
    ).toBeInTheDocument();
  });

  it("puts the page under Issues while preserving its project path (ISS-13436)", () => {
    renderHeader({
      breadcrumbRoot: { label: "Issues", href: "/acme/issues" },
      document: DOCUMENT_HEADER_PROJECT_DOCUMENT,
    });
    const trail = screen.getByRole("navigation", { name: "breadcrumb" });

    expect(within(trail).getByRole("link", { name: "Issues" })).toHaveAttribute(
      "href",
      "/acme/issues"
    );
    expect(
      within(trail).queryByRole("link", { name: DOCUMENTS_BREADCRUMB_LABEL })
    ).toBeNull();
    expect(within(trail).getAllByRole("link")).toHaveLength(3);
    expect(
      within(trail).getByRole("link", { name: "Platform" })
    ).toHaveAttribute("href", "/acme/teams/t-1/projects");
    expect(
      within(trail).getByRole("link", { name: "Q4 launch" })
    ).toHaveAttribute("href", "/acme/teams/t-1/projects/p-1");
    expect(
      within(trail).getByText("PRD-12 Checkout redesign", {
        selector: '[aria-current="page"]',
      })
    ).toBeInTheDocument();
  });

  it("names the page heading by the slug and title", () => {
    renderHeader();

    expect(
      screen.getByRole("heading", { level: 1, name: "DOC-7 Release notes" })
    ).toBeInTheDocument();
  });

  it("renders the favorite toggle", () => {
    renderHeader();

    expect(
      screen.getByRole("button", { name: "Add to favorites" })
    ).toBeInTheDocument();
  });

  it("shows the host's comments toggle, which reports the rail state", async () => {
    const onOpenChange = vi.fn();
    const { rerender } = renderHeader({
      commentsToggle: (
        <CommentsPaneToggleButton onOpenChange={onOpenChange} open={true} />
      ),
    });
    const open = screen.getByRole("button", {
      name: CommentsPaneToggleLabel.Hide,
    });
    expect(open).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(open);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);

    rerender({
      commentsToggle: (
        <CommentsPaneToggleButton onOpenChange={onOpenChange} open={false} />
      ),
    });
    expect(
      screen.getByRole("button", { name: CommentsPaneToggleLabel.Show })
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("offers four actions on the latest version", async () => {
    renderHeader({ isViewingHistorical: false });

    expect(await openMenuItemNames()).toEqual([
      DocumentDetailActionLabel.ExportMarkdown,
      DocumentDetailActionLabel.CopyMarkdown,
      DocumentDetailActionLabel.MoveToProject,
      DocumentDetailActionLabel.Delete,
    ]);
  });

  it("adds Restore Version while an older version is viewed", async () => {
    renderHeader({ isViewingHistorical: true });

    expect(await openMenuItemNames()).toEqual([
      DocumentDetailActionLabel.ExportMarkdown,
      DocumentDetailActionLabel.CopyMarkdown,
      DocumentDetailActionLabel.RestoreVersion,
      DocumentDetailActionLabel.MoveToProject,
      DocumentDetailActionLabel.Delete,
    ]);
  });

  it("draws the shared Layers2 move icon on Move to Project (ISS-13571)", async () => {
    renderHeader();
    await userEvent.click(screen.getByRole("button", { name: MORE_OPTIONS }));

    const move = await screen.findByRole("menuitem", {
      name: DocumentDetailActionLabel.MoveToProject,
    });
    expect(move.querySelector("svg.lucide-layers-2")).not.toBeNull();
  });

  it.each(HANDLER_BY_LABEL)(
    "%s calls only its own handler",
    async (label, handler) => {
      const { props } = renderHeader({ isViewingHistorical: true });
      await userEvent.click(screen.getByRole("button", { name: MORE_OPTIONS }));
      await userEvent.click(
        await screen.findByRole("menuitem", { name: label })
      );

      for (const [, other] of HANDLER_BY_LABEL) {
        expect(props[other]).toHaveBeenCalledTimes(other === handler ? 1 : 0);
      }
    }
  );

  it("renders none of the retired per-type entries or toggle labels", async () => {
    renderHeader({ isViewingHistorical: true });

    expect(
      screen.queryByRole("button", { name: "Toggle chat panel" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Toggle side panel" })
    ).not.toBeInTheDocument();
    const names = await openMenuItemNames();
    for (const retired of [
      "Rename",
      "Export .md",
      "Export to Linear",
      "Move...",
      "Delete Plan",
      "Delete Document",
    ]) {
      expect(names).not.toContain(retired);
    }
  });
});

describe("DocumentDetailHeader inside the Inbox detail pane", () => {
  it("draws nothing, because the pane has its own header", () => {
    const navigation = createMemoryNavigation({ orgSlug: "acme" });
    render(
      <AppCoreStoryProviders
        navigationAdapter={navigation.adapter}
        queryData={[[artifactFavoriteKeys.list(), []]]}
      >
        <ArtifactDetailContentOnly>
          <DocumentDetailHeader
            commentsToggle={null}
            document={DOCUMENT_HEADER_ORG_DOCUMENT}
            isViewingHistorical={false}
            onCopyMarkdown={vi.fn()}
            onDelete={vi.fn()}
            onExportMarkdown={vi.fn()}
            onMoveToProject={vi.fn()}
            onRestoreVersion={vi.fn()}
          />
        </ArtifactDetailContentOnly>
      </AppCoreStoryProviders>
    );

    expect(screen.queryByRole("button", { name: MORE_OPTIONS })).toBeNull();
  });
});
