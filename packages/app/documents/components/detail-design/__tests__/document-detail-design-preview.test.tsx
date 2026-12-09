import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { INLINE_ATTACHMENT_BADGE_LABEL } from "@repo/app/documents/lib/attachment-visibility";
import type { GenericCommentRecord } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-comments-rail";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ARTIFACT_EDIT_BAR_LABEL } from "../../artifact-canvas-toolbar";
import {
  DOCUMENT_DESIGN_ARTIFACT,
  DOCUMENT_DESIGN_ATTACHMENTS,
  DOCUMENT_DESIGN_PASTED_IMAGE,
} from "../document-detail-design-fixtures";
import {
  DOCUMENT_EMPTY_BODY_PLACEHOLDER,
  DocumentArtifactPanel,
  DocumentDesignState,
  DocumentDetailDesignPreview,
} from "../document-detail-design-preview";

const directory = vi.hoisted(() => {
  const settled = <T,>(data: T[]) => ({
    data,
    isPending: false,
    isError: false,
    fetchStatus: "idle",
  });
  return {
    users: settled([
      {
        id: "00000000-0000-7000-8000-000000000101",
        firstName: "Emily",
        lastName: "Carter",
      },
      {
        id: "00000000-0000-7000-8000-000000000102",
        firstName: "Jake",
        lastName: "Morrison",
      },
    ]),
    projects: settled([
      { id: "00000000-0000-7000-8000-000000000120", name: "Atlas" },
      { id: "00000000-0000-7000-8000-000000000121", name: "Orion" },
    ]),
    tags: settled([
      {
        id: "00000000-0000-7000-8000-000000000130",
        name: "frontend",
        color: "blue",
      },
      {
        id: "00000000-0000-7000-8000-000000000132",
        name: "backend",
        color: "green",
      },
    ]),
  };
});
vi.mock("@repo/app/users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useOrganizationUsers: () => directory.users,
}));
vi.mock("@repo/app/projects/hooks/use-projects", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useProjects: () => directory.projects,
}));
vi.mock("@repo/app/tags/hooks/use-tags", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTags: () => directory.tags,
}));
vi.mock("@repo/navigation/link", () => ({
  Link: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a className={className} href={href}>
      {children}
    </a>
  ),
}));
vi.mock("@repo/app/documents/components/attach-files-button", () => ({
  AttachFilesButton: ({
    onFileSelected,
  }: {
    onFileSelected?: (file: File) => void;
  }) => (
    <button
      onClick={() =>
        onFileSelected?.(
          new File(["notes"], "picked-notes.md", { type: "text/markdown" })
        )
      }
      type="button"
    >
      Attach files
    </button>
  ),
}));
vi.mock("@repo/app/shared/components/user-link", () => ({
  UserLink: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));

const COMMENTS_RAIL_RE = /^Comments$/;
const COMMENTS_TOGGLE_RE = /comments rail$/;
const SESSION_COMMENTS_RAIL_RE = /^Session comments$/;
const APPROVER_RE = /approver/i;
const IN_PROGRESS_RE = /In progress/i;
const TABS = ["Artifact", "Sessions", "Details", "Activity"];
const DELETE_RE = /^Delete /;
const ASSIGNEE_RE = /^Assignee/;

describe("DocumentDetailDesignPreview (ISS-12586)", () => {
  it("shows the shipped tabs and the document canvas", () => {
    render(<DocumentDetailDesignPreview />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(
      TABS
    );
    expect(
      screen.getByRole("button", { name: "Select version" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add comment" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Fixture: Proposal" })
    ).toBeInTheDocument();
  });

  it("opens the canvas with the Issue page's toolbar: fields, the version, and the edit bar under it", () => {
    render(<DocumentDetailDesignPreview />);
    const toolbar = screen.getByRole("region", { name: "Document toolbar" });
    expect(toolbar).toHaveClass("sticky");
    expect(
      within(toolbar).queryByText(DOCUMENT_DESIGN_ARTIFACT.slug)
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).getByRole("combobox", { name: ASSIGNEE_RE })
    ).toBeInTheDocument();
    expect(
      within(toolbar).getByRole("button", { name: "Select version" })
    ).toBeInTheDocument();
    expect(
      within(toolbar).getByRole("button", { name: "Publish" })
    ).toBeInTheDocument();
    const editBar = within(toolbar).getByRole("toolbar", {
      name: ARTIFACT_EDIT_BAR_LABEL,
    });
    for (const name of ["Bold", "Heading 1", "Bullet List", "Link"]) {
      expect(within(editBar).getByRole("button", { name })).toBeEnabled();
    }
    expect(
      within(toolbar).queryByRole("button", { name: "Add comment" })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Comment" })).toBeNull();
    const addComment = screen.getByRole("button", { name: "Add comment" });
    expect(
      screen.getByRole("button", { name: COMMENTS_TOGGLE_RE }).parentElement
    ).toContainElement(addComment);
  });

  it("puts Add comment in the header on the Artifact tab only", async () => {
    const user = userEvent.setup();
    render(<DocumentDetailDesignPreview />);
    await user.click(screen.getByRole("tab", { name: "Sessions" }));
    expect(
      screen.getByRole("button", { name: COMMENTS_TOGGLE_RE })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add comment" })
    ).not.toBeInTheDocument();
  });

  it("mounts the comments rail beside Artifact and Sessions only, as Branch does", async () => {
    const user = userEvent.setup();
    render(<DocumentDetailDesignPreview />);
    expect(
      screen.getByRole("complementary", { name: COMMENTS_RAIL_RE })
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Sessions" }));
    expect(
      screen.getByRole("complementary", { name: SESSION_COMMENTS_RAIL_RE })
    ).toBeInTheDocument();

    for (const tab of ["Details", "Activity"]) {
      await user.click(screen.getByRole("tab", { name: tab }));
      expect(
        screen.queryByRole("complementary", { name: COMMENTS_RAIL_RE })
      ).not.toBeInTheDocument();
    }
  });

  it("gives the Details tab Current version and no Document type or Approver (PRD-799)", () => {
    render(<DocumentDetailDesignPreview initialTab="details" />);
    expect(
      within(screen.getByRole("group", { name: "Slug" })).getByText("DOC-0042")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Current version" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Document type" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Approver" })
    ).not.toBeInTheDocument();
  });

  it("leaves the approver and the issue-only statuses out of the Document feed", () => {
    render(<DocumentDetailDesignPreview initialTab="activity" />);
    const feed = screen.getByRole("list", { name: "Activity" });
    expect(within(feed).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(within(feed).queryByText(APPROVER_RE)).not.toBeInTheDocument();
    expect(within(feed).queryByText(IN_PROGRESS_RE)).not.toBeInTheDocument();
  });

  it("highlights the passage an open text comment quotes (DI-05)", () => {
    const { container } = render(
      <DocumentDetailDesignPreview state={DocumentDesignState.TextComment} />
    );
    expect(container.querySelector("mark")).toHaveTextContent(
      "Its body grows with its content and the page scrolls"
    );
  });

  it("opens a blank document ready to write, at version 1 (DI-05)", () => {
    render(
      <DocumentDetailDesignPreview state={DocumentDesignState.BlankDocument} />
    );
    expect(
      screen.getByRole("textbox", { name: "Document body" })
    ).toHaveAttribute("placeholder", DOCUMENT_EMPTY_BODY_PLACEHOLDER);
    expect(screen.getAllByText("Untitled document").length).toBeGreaterThan(0);
  });

  it("asks a signed-out Desktop reader to sign in (DI-05)", () => {
    render(
      <DocumentDetailDesignPreview
        state={DocumentDesignState.DesktopSignedOut}
      />
    );
    expect(
      screen.getByText("Sign in to open this document")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });
});

function textComment(id: string, quote: string): GenericCommentRecord {
  return {
    anchor: {
      documentVersion: 5,
      kind: CommentAnchorKind.Text,
      quote: { exact: quote, prefix: "", suffix: "" },
    },
    author: "Riley Chen",
    body: "Fixture: a note on this passage.",
    context: quote,
    id,
    source: { provider: "native" },
    status: "open",
    time: "now",
  };
}

describe("DocumentDetailDesignPreview review fixes (whitlockk, #9214)", () => {
  it("marks every quoted passage, whatever order the comments came in", () => {
    const { container } = render(
      <DocumentArtifactPanel
        comments={[
          textComment("later", "Its body grows with its content"),
          textComment("earlier", "the Artifact tab is the artifact itself"),
        ]}
      />
    );
    const marks = [...container.querySelectorAll("mark")].map(
      (mark) => mark.textContent
    );
    expect(marks).toEqual([
      "the Artifact tab is the artifact itself",
      "Its body grows with its content",
    ]);
  });

  it("describes the blank document on Details too: its slug and version 1", () => {
    render(
      <DocumentDetailDesignPreview
        initialTab={ArtifactDetailTab.Details}
        state={DocumentDesignState.BlankDocument}
      />
    );
    expect(screen.getAllByText("DOC-0043").length).toBeGreaterThan(0);
    expect(screen.queryByText("DOC-0042")).toBeNull();
  });
});

describe("DocumentDetailDesignPreview attachments (ISS-11363)", () => {
  const PASTED = DOCUMENT_DESIGN_PASTED_IMAGE.filename;
  const document = () => screen.getByRole("region", { name: "Document" });

  it("puts Attach files in the toolbar and lists the files, not the image the body shows", () => {
    render(<DocumentDetailDesignPreview />);
    const canvas = document();
    expect(
      within(
        screen.getByRole("region", { name: "Document toolbar" })
      ).getByRole("button", { name: "Attach files" })
    ).toBeInTheDocument();
    for (const { filename } of DOCUMENT_DESIGN_ATTACHMENTS) {
      expect(within(canvas).getByText(filename)).toBeInTheDocument();
    }
    expect(within(canvas).queryByText(PASTED)).toBeNull();
  });

  it("keeps attachments off the Details tab", () => {
    render(
      <DocumentDetailDesignPreview initialTab={ArtifactDetailTab.Details} />
    );
    expect(screen.queryByRole("button", { name: "Attach files" })).toBeNull();
    for (const { filename } of DOCUMENT_DESIGN_ATTACHMENTS) {
      expect(screen.queryByText(filename)).toBeNull();
    }
  });

  it("offers only Attach files on a blank document", () => {
    render(
      <DocumentDetailDesignPreview state={DocumentDesignState.BlankDocument} />
    );
    expect(
      screen.getByRole("button", { name: "Attach files" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: DELETE_RE })).toBeNull();
    for (const { filename } of DOCUMENT_DESIGN_ATTACHMENTS) {
      expect(screen.queryByText(filename)).toBeNull();
    }
  });

  it("lists the pasted image on an older version and asks before deleting it", async () => {
    const user = userEvent.setup();
    render(
      <DocumentDetailDesignPreview state={DocumentDesignState.OlderVersion} />
    );
    expect(screen.getByText(PASTED)).toBeInTheDocument();
    expect(screen.getByText(INLINE_ATTACHMENT_BADGE_LABEL)).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("region", { name: "Document toolbar" })
      ).getByRole("button", { name: "Attach files" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: `Delete ${PASTED}` }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete referenced attachment?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Delete attachment" })
    );
    expect(screen.queryByText(PASTED)).toBeNull();
  });

  it("hides the pasted image again on Back to latest", async () => {
    const user = userEvent.setup();
    render(
      <DocumentDetailDesignPreview state={DocumentDesignState.OlderVersion} />
    );
    await user.click(screen.getByRole("button", { name: "Back to latest" }));
    expect(screen.queryByText(PASTED)).toBeNull();
  });

  it("shows the pasted image in the body on the latest version only", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <DocumentDetailDesignPreview state={DocumentDesignState.OlderVersion} />
    );
    const bodyImage = () =>
      container.querySelector(`[data-document-body] img[alt="${PASTED}"]`);
    expect(bodyImage()).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to latest" }));
    expect(bodyImage()).not.toBeNull();
  });

  it("adds the file Attach files picks to the list", async () => {
    const user = userEvent.setup();
    render(<DocumentDetailDesignPreview />);
    await user.click(screen.getByRole("button", { name: "Attach files" }));
    expect(screen.getByText("picked-notes.md")).toBeInTheDocument();
  });

  it("deletes a file nothing references without asking", async () => {
    const user = userEvent.setup();
    render(<DocumentDetailDesignPreview />);
    const [first] = DOCUMENT_DESIGN_ATTACHMENTS;
    await user.click(
      screen.getByRole("button", { name: `Delete ${first.filename}` })
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByText(first.filename)).toBeNull();
  });
});
