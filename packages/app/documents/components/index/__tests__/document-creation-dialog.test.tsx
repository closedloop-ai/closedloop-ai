import {
  type CreateDocumentInput,
  DocumentStatus,
  DocumentType,
} from "@repo/api/src/types/document";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { USER_SELECT_LOADING_LABEL } from "@repo/design-system/components/ui/user-select-popover";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  navigate: vi.fn(),
  createDocumentOptions: vi.fn(),
  currentUserPending: false,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    navigate: mocks.navigate,
    replace: vi.fn(),
    back: vi.fn(),
  }),
}));

vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (orgRelativePath: string) => `/acme${orgRelativePath}`,
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({
    data: mocks.currentUserPending ? undefined : { id: "user-sam" },
    isPending: mocks.currentUserPending,
  }),
  useOrganizationUsers: () => ({
    data: [
      {
        avatarUrl: null,
        email: "person-65762bc9@example.com",
        firstName: "Pascoe",
        id: "user-pascoe",
        lastName: "Birchall",
      },
      {
        avatarUrl: null,
        email: "sam@example.com",
        firstName: "Sam",
        id: "user-sam",
        lastName: "Chen",
      },
    ],
  }),
}));

vi.mock("@repo/app/documents/hooks/use-documents", async () => {
  const actual = await vi.importActual(
    "@repo/app/documents/hooks/use-documents"
  );
  return {
    ...actual,
    useCreateDocument: (options?: unknown) => {
      mocks.createDocumentOptions(options);
      return { isPending: false, mutate: mocks.mutate };
    },
  };
});

import { DocumentCreationDialog } from "../document-creation-dialog";

const OWNER_TRIGGER = /^Owner: Sam Chen$/;
const OWNER_UNASSIGNED_TRIGGER = /Owner: Unassigned/;
const CLEAR_ITEM_NAME = "Clear selection";
const STATUS_IN_REVIEW_TRIGGER = /^In review$/;

vi.mock("@repo/rich-text", async () => ({
  RichTextEditor: (
    await import("@repo/app/shared/test-fixtures/rich-text-editor-stub")
  ).RichTextEditorStub,
}));

const TITLE = "Document title";
const CREATE = "Create document";
const PASCOE = /Pascoe Birchall/;
const IN_REVIEW = /In review/;

function lastInput(): CreateDocumentInput {
  return mocks.mutate.mock.calls.at(-1)?.[0] as CreateDocumentInput;
}

function resolveCreate() {
  mocks.mutate.mockImplementation(
    (
      _input: CreateDocumentInput,
      opts?: { onSuccess?: (doc: unknown) => void }
    ) => {
      opts?.onSuccess?.(
        createMockDocument({
          id: "doc-1",
          slug: "DOC-1",
          type: DocumentType.Doc,
        })
      );
    }
  );
}

describe("DocumentCreationDialog", { timeout: 30_000 }, () => {
  afterEach(() => {
    mocks.currentUserPending = false;
    vi.clearAllMocks();
    cleanup();
  });

  it("creates the org-level Document with the description, status and owner, and opens it", async () => {
    resolveCreate();
    const onOpenChange = vi.fn();
    render(<DocumentCreationDialog onOpenChange={onOpenChange} open />);
    fireEvent.change(screen.getByRole("textbox", { name: TITLE }), {
      target: { value: " Team Handbook " },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: "Document description" }),
      { target: { value: "How we work." } }
    );
    fireEvent.click(screen.getByRole("button", { name: OWNER_TRIGGER }));
    fireEvent.click(await screen.findByRole("option", { name: PASCOE }));
    fireEvent.click(screen.getByRole("button", { name: CREATE }));

    expect(lastInput()).toEqual({
      assigneeId: "user-pascoe",
      content: "How we work.",
      status: DocumentStatus.Draft,
      title: "Team Handbook",
      type: DocumentType.Doc,
    });
    expect(mocks.createDocumentOptions).toHaveBeenCalledWith({
      suppressDefaultErrorToast: true,
    });
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("starts the Owner on the creator, whom the API assigns, and sends them", () => {
    render(<DocumentCreationDialog onOpenChange={vi.fn()} open />);
    expect(
      screen.getByRole("button", { name: OWNER_TRIGGER })
    ).toHaveTextContent("Sam Chen");
    fireEvent.change(screen.getByRole("textbox", { name: TITLE }), {
      target: { value: "Team Handbook" },
    });
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    expect(lastInput()).toMatchObject({ assigneeId: "user-sam" });
  });

  // ISS-14493 IL-7, Daveth Oakhurst 2026-11-24 ("option 2"): Create is held with
  // `aria-disabled`, so a click is a submit attempt that creates nothing.
  it("IL-7 holds Create with no title, and a click on it creates nothing", () => {
    render(<DocumentCreationDialog onOpenChange={vi.fn()} open />);
    const create = screen.getByRole("button", { name: CREATE });
    expect(create).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(create);

    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("AC-1 hides Clear selection in the production creation Owner picker", async () => {
    render(<DocumentCreationDialog onOpenChange={vi.fn()} open />);
    fireEvent.click(screen.getByRole("button", { name: OWNER_TRIGGER }));
    await screen.findByRole("option", { name: PASCOE });
    expect(screen.queryByRole("option", { name: CLEAR_ITEM_NAME })).toBeNull();
  });

  it("AC-1 shows pending Owner while the creator is loading", () => {
    mocks.currentUserPending = true;
    render(<DocumentCreationDialog onOpenChange={vi.fn()} open />);
    expect(
      screen.getByRole("button", {
        name: `Owner: ${USER_SELECT_LOADING_LABEL}`,
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: OWNER_UNASSIGNED_TRIGGER })
    ).toBeNull();
  });

  it("AC-2 asks before discarding an owner-only change", async () => {
    render(<DocumentCreationDialog onOpenChange={vi.fn()} open />);
    fireEvent.click(screen.getByRole("button", { name: OWNER_TRIGGER }));
    fireEvent.click(await screen.findByRole("option", { name: PASCOE }));
    fireEvent.click(screen.getByRole("button", { name: "Close creator" }));
    expect(
      await screen.findByRole("dialog", { name: "Discard this document?" })
    ).toBeInTheDocument();
  });

  it("starts from the lane's status and offers no type picker", () => {
    render(
      <DocumentCreationDialog
        initialStatus={DocumentStatus.InReview}
        onOpenChange={vi.fn()}
        open
      />
    );
    expect(
      screen.getByRole("button", { name: STATUS_IN_REVIEW_TRIGGER })
    ).toHaveTextContent(IN_REVIEW);
    expect(
      screen.queryByRole("button", { name: "Set artifact type… Required" })
    ).toBeNull();
  });

  it("stays on the list with Create more, clearing the title", () => {
    resolveCreate();
    render(<DocumentCreationDialog onOpenChange={vi.fn()} open />);
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByRole("textbox", { name: TITLE }), {
      target: { value: "First" },
    });
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue("");
  });

  it("after Create more success, Escape closes without a prompt", async () => {
    resolveCreate();
    const onOpenChange = vi.fn();
    render(<DocumentCreationDialog onOpenChange={onOpenChange} open />);
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByRole("textbox", { name: TITLE }), {
      target: { value: "First" },
    });
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue("");
    await userEvent.setup().keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(
      screen.queryByRole("dialog", { name: "Discard this document?" })
    ).toBeNull();
  });

  it("keeps the title and offers Try again with the server's own sentence on a rejection", () => {
    mocks.mutate.mockImplementation(
      (
        _input: CreateDocumentInput,
        opts?: { onError?: (error: Error) => void }
      ) => {
        opts?.onError?.(new Error("Only admins can create documents here"));
      }
    );
    render(<DocumentCreationDialog onOpenChange={vi.fn()} open />);
    fireEvent.change(screen.getByRole("textbox", { name: TITLE }), {
      target: { value: "Team Handbook" },
    });
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    expect(
      screen.getByText("Only admins can create documents here")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Couldn't create this document")
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue(
      "Team Handbook"
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
  });
});
