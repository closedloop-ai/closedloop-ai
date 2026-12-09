import {
  type ArtifactStatus,
  DOCUMENT_STATUS_OPTIONS,
  type Document,
  DocumentStatus,
  DocumentType,
  ISSUE_STATUS_OPTIONS,
} from "@repo/api/src/types/document";
import { CreateDocumentModal } from "@repo/app/projects/components/detail/create-document-modal";
import {
  ARTIFACT_STATUS_LABELS,
  DOCUMENT_TYPE_BADGE_LABELS,
  DOCUMENT_TYPE_LABELS,
} from "@repo/app/projects/lib/project-constants";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createContext, type ReactNode, useContext } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SelectCtx = { onValueChange?: (v: string) => void; value?: string };
const SelectContext = createContext<SelectCtx>({});
const PopoverOpenContext = createContext(false);

type RepoSelection = {
  primary: { fullName: string; branch: string };
  additional: { fullName: string; branch: string }[];
};

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
  refetchProjects: vi.fn(),
  projectsState: {
    data: [] as { id: string; name: string }[],
    isLoading: false,
    isError: false,
  },
  projectsOpts: vi.fn(),
  artifacts: [] as unknown[],
  loadingSources: false,
  docsOpts: vi.fn(),
  members: [] as unknown[],
  isLoadingUsers: false,
  jobRepoProps: vi.fn(),
  resolvedOpts: vi.fn(),
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useCreateDocument: () => ({
    mutate: mocks.mutate,
    isPending: mocks.isPending,
  }),
  useDocumentsByProject: (id: string, opts: unknown) => {
    mocks.docsOpts(id, opts);
    return { data: mocks.artifacts, isLoading: mocks.loadingSources };
  },
}));
vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useProjectsByTeam: (id: string, opts: unknown) => {
    mocks.projectsOpts(id, opts);
    return { ...mocks.projectsState, refetch: mocks.refetchProjects };
  },
}));
vi.mock("@repo/app/teams/hooks/use-teams", () => ({
  useTeamMembers: () => ({
    data: mocks.members,
    isLoading: mocks.isLoadingUsers,
  }),
}));
vi.mock(
  "@repo/app/documents/editors/shared/job-repositories/use-resolved-job-repos",
  () => ({
    useResolvedJobRepos: (opts: unknown) => {
      mocks.resolvedOpts(opts);
      return { marker: "resolved" };
    },
  })
);
vi.mock("@repo/app/documents/editors/shared/job-repositories-section", () => ({
  JobRepositoriesSection: (props: {
    onChange: (s: RepoSelection | null) => void;
    requirePrimary: boolean;
  }) => {
    mocks.jobRepoProps(props);
    return (
      <div>
        <button
          onClick={() =>
            props.onChange({
              primary: { fullName: "  org/repo ", branch: " main " },
              additional: [{ fullName: "org/other", branch: "dev" }],
            })
          }
          type="button"
        >
          pick-repos
        </button>
        <button
          onClick={() =>
            props.onChange({
              primary: { fullName: "org/repo", branch: "" },
              additional: [],
            })
          }
          type="button"
        >
          pick-repo-no-branch
        </button>
        <button onClick={() => props.onChange(null)} type="button">
          pick-null
        </button>
      </div>
    );
  },
}));
vi.mock("@repo/design-system/components/ui/select", () => ({
  Select: ({
    children,
    onValueChange,
    value,
    disabled,
  }: {
    children: ReactNode;
    onValueChange?: (v: string) => void;
    value?: string;
    disabled?: boolean;
  }) => (
    <SelectContext.Provider value={{ onValueChange, value }}>
      <div data-disabled={disabled} data-testid="select" data-value={value}>
        {children}
      </div>
    </SelectContext.Provider>
  ),
  SelectTrigger: ({ children, id }: { children: ReactNode; id?: string }) => (
    <div id={id}>{children}</div>
  ),
  SelectValue: ({ placeholder }: { placeholder?: string }) => (
    <span>{placeholder}</span>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => {
    const ctx = useContext(SelectContext);
    return (
      <button onClick={() => ctx.onValueChange?.(value)} type="button">
        {children}
      </button>
    );
  },
}));
vi.mock("@repo/design-system/components/ui/popover", () => ({
  Popover: ({
    children,
    open,
    onOpenChange,
  }: {
    children: ReactNode;
    open: boolean;
    onOpenChange: (o: boolean) => void;
  }) => (
    <div>
      <button onClick={() => onOpenChange(!open)} type="button">
        toggle-popover
      </button>
      <PopoverOpenContext.Provider value={open}>
        {children}
      </PopoverOpenContext.Provider>
    </div>
  ),
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: ReactNode }) => {
    const isOpen = useContext(PopoverOpenContext);
    return isOpen ? <div>{children}</div> : null;
  },
}));
vi.mock("@repo/design-system/components/ui/command", () => ({
  Command: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandInput: () => <input aria-label="cmd-input" />,
  CommandList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandEmpty: ({ children }: { children: ReactNode }) => (
    <div data-testid="cmd-empty">{children}</div>
  ),
  CommandGroup: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  CommandItem: ({
    children,
    onSelect,
  }: {
    children: ReactNode;
    onSelect: () => void;
  }) => (
    <button onClick={onSelect} type="button">
      {children}
    </button>
  ),
}));
vi.mock("@repo/design-system/components/ui/user-select-popover", () => ({
  UserSelectPopover: ({
    users,
    onSelect,
    value,
    placeholder,
    disabled,
  }: {
    users: { id: string; name: string }[];
    onSelect: (u: { id: string; name: string } | null) => void;
    value: { id: string } | null;
    placeholder: string;
    disabled: boolean;
  }) => (
    <div>
      <span data-testid="approver-placeholder">{placeholder}</span>
      <span data-testid="approver-disabled">{String(disabled)}</span>
      <span data-testid="approver-value">{value?.id ?? "none"}</span>
      {users.map((u) => (
        <button key={u.id} onClick={() => onSelect(u)} type="button">
          approver-{u.id}
        </button>
      ))}
    </div>
  ),
}));

const TEAM_ID = "team-1";
const PROJECT_ID = "proj-1";
const FILE_NAME_INPUT_LABEL = /file name/i;
const TITLE_INPUT_LABEL = /^title/i;
const APPROVER_BUTTON = /approver-/;
const UPLOAD_MD_BUTTON = /Upload \.md/;

function makeSource(
  id: string,
  type: DocumentType,
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    type,
    title: `Title ${id}`,
    slug: `SLUG-${id}`,
    status: DocumentStatus.Approved,
    approver: null,
    ...extra,
  };
}

function renderModal(
  props: Partial<React.ComponentProps<typeof CreateDocumentModal>> = {}
) {
  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  const utils = render(
    <CreateDocumentModal
      documentType={DocumentType.Prd}
      onOpenChange={onOpenChange}
      onSuccess={onSuccess}
      open
      projectId={PROJECT_ID}
      teamId={TEAM_ID}
      {...props}
    />,
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            userId: "user-1",
            orgId: "org-a",
          })}
        >
          {children}
        </AuthAdapterProvider>
      ),
    }
  );
  return { ...utils, onOpenChange, onSuccess };
}

function titleInput() {
  return screen.getByLabelText(TITLE_INPUT_LABEL);
}

function submitButton(type: DocumentType = DocumentType.Prd) {
  return screen.getByRole("button", {
    name: `Create ${DOCUMENT_TYPE_LABELS[type]}`,
  });
}

beforeEach(() => {
  localStorage.clear();
  mocks.isPending = false;
  mocks.projectsState = { data: [], isLoading: false, isError: false };
  mocks.artifacts = [];
  mocks.loadingSources = false;
  mocks.members = [];
  mocks.isLoadingUsers = false;
});

afterEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mocks.mutate.mockReset();
});

describe("CreateDocumentModal", () => {
  it("ISS-14436 starts on the valid last-used project", () => {
    localStorage.setItem(
      "issues:last-used-project::id:user-1:org-a",
      JSON.stringify("p9")
    );
    mocks.projectsState.data = [
      { id: "p1", name: "One" },
      { id: "p9", name: "Nine" },
    ];
    renderModal({ projectId: undefined });
    fireEvent.change(titleInput(), { target: { value: "Fixture PRD" } });
    fireEvent.click(submitButton());
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "p9" }),
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  it.each(["deleted-project", null])(
    "ISS-14436 preserves required project selection without a valid remembered project (%s)",
    (remembered) => {
      if (remembered) {
        localStorage.setItem(
          "issues:last-used-project::id:user-1:org-a",
          JSON.stringify(remembered)
        );
      }
      mocks.projectsState.data = [
        { id: "p1", name: "One" },
        { id: "p9", name: "Nine" },
      ];
      renderModal({ projectId: undefined });
      fireEvent.change(titleInput(), { target: { value: "Fixture PRD" } });
      expect(submitButton()).toHaveProperty("disabled", true);
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(mocks.resolvedOpts).toHaveBeenCalledWith({
        projectId: "",
        enabled: false,
      });
      fireEvent.click(screen.getByRole("button", { name: "One" }));
      fireEvent.click(submitButton());
      expect(mocks.mutate).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: "p1" }),
        expect.objectContaining({ onSuccess: expect.any(Function) })
      );
    }
  );

  it("ISS-14436 leaves implementation-plan selection and last-used memory unchanged", () => {
    const key = "issues:last-used-project::id:user-1:org-a";
    localStorage.setItem(key, JSON.stringify("p9"));
    mocks.projectsState.data = [
      { id: "p1", name: "One" },
      { id: "p9", name: "Nine" },
    ];
    renderModal({
      projectId: undefined,
      documentType: DocumentType.ImplementationPlan,
    });
    fireEvent.change(titleInput(), { target: { value: "Fixture plan" } });
    expect(submitButton(DocumentType.ImplementationPlan)).toHaveProperty(
      "disabled",
      true
    );
    fireEvent.click(screen.getByRole("button", { name: "One" }));
    fireEvent.click(submitButton(DocumentType.ImplementationPlan));
    expect(mocks.mutate).toHaveBeenCalledOnce();
    act(() =>
      mocks.mutate.mock.calls[0][1].onSuccess(
        createMockDocument({ projectId: "p1" })
      )
    );
    expect(localStorage.getItem(key)).toBe(JSON.stringify("p9"));
  });

  it("ISS-14436 preserves an explicitly fixed project instead of the remembered default", () => {
    localStorage.setItem(
      "issues:last-used-project::id:user-1:org-a",
      JSON.stringify("p9")
    );
    renderModal();
    fireEvent.change(titleInput(), { target: { value: "Fixture PRD" } });
    fireEvent.click(submitButton());
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: PROJECT_ID }),
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  // ISS-14839: a fixed project wins even when the team's project list already
  // holds the remembered one, as a cached list does while the query is disabled.
  it("ISS-14436 keeps a fixed project although the remembered project is in the loaded list", () => {
    localStorage.setItem(
      "issues:last-used-project::id:user-1:org-a",
      JSON.stringify("p9")
    );
    mocks.projectsState.data = [
      { id: PROJECT_ID, name: "Fixed" },
      { id: "p9", name: "Nine" },
    ];
    renderModal();
    fireEvent.change(titleInput(), { target: { value: "Fixture PRD" } });
    fireEvent.click(submitButton());
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: PROJECT_ID }),
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  // ISS-14839: memory takes the project the successful receipt names, not the
  // form's selection (#10194 "only a successful PRD receipt updates memory").
  it("ISS-14436 remembers the receipt's project rather than the submitted choice", () => {
    const key = "issues:last-used-project::id:user-1:org-a";
    renderModal({ projectId: "p9" });
    fireEvent.change(titleInput(), { target: { value: "Fixture PRD" } });
    fireEvent.click(submitButton());
    act(() =>
      mocks.mutate.mock.calls[0][1].onSuccess(
        createMockDocument({ projectId: "p1" })
      )
    );
    expect(localStorage.getItem(key)).toBe(JSON.stringify("p1"));
  });

  it("ISS-14436 remembers only the project confirmed by a successful create", () => {
    const key = "issues:last-used-project::id:user-1:org-a";
    localStorage.setItem(key, JSON.stringify("p1"));
    renderModal({ projectId: "p9" });
    fireEvent.change(titleInput(), { target: { value: "Fixture PRD" } });
    fireEvent.click(submitButton());
    expect(localStorage.getItem(key)).toBe(JSON.stringify("p1"));
    act(() =>
      mocks.mutate.mock.calls[0][1].onSuccess(
        createMockDocument({ projectId: "p9" })
      )
    );
    expect(localStorage.getItem(key)).toBe(JSON.stringify("p9"));
  });

  it("ISS-14436 does not remember a cancelled project choice", () => {
    const key = "issues:last-used-project::id:user-1:org-a";
    localStorage.setItem(key, JSON.stringify("p1"));
    mocks.projectsState.data = [
      { id: "p1", name: "One" },
      { id: "p9", name: "Nine" },
    ];
    renderModal({ projectId: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Nine" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(localStorage.getItem(key)).toBe(JSON.stringify("p1"));
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("renders the type label in title and description", () => {
    renderModal();
    const label = DOCUMENT_TYPE_LABELS[DocumentType.Prd];
    expect(
      screen.getByRole("heading", { name: `Create ${label}` })
    ).toBeTruthy();
    expect(
      screen.getByText(`Create a new ${label.toLowerCase()} for this project.`)
    ).toBeTruthy();
    expect(
      screen.getByPlaceholderText(`Enter ${label.toLowerCase()} title`)
    ).toBeTruthy();
  });

  it("hides project selector when projectId is provided and disables project query", () => {
    renderModal();
    expect(screen.queryByText("Select a project...")).toBeNull();
    expect(mocks.projectsOpts).toHaveBeenCalledWith(TEAM_ID, {
      enabled: false,
    });
    expect(mocks.resolvedOpts).toHaveBeenCalledWith({
      projectId: PROJECT_ID,
      enabled: true,
    });
  });

  it("shows project selector and enables project query when no projectId", () => {
    mocks.projectsState.data = [{ id: "p9", name: "Nine" }];
    renderModal({ projectId: undefined });
    expect(screen.getByText("Select a project...")).toBeTruthy();
    expect(screen.getByText("Nine")).toBeTruthy();
    expect(mocks.projectsOpts).toHaveBeenCalledWith(TEAM_ID, { enabled: true });
    expect(mocks.resolvedOpts).toHaveBeenCalledWith({
      projectId: "",
      enabled: false,
    });
  });

  it("disables project query when closed", () => {
    renderModal({ open: false, projectId: undefined });
    expect(mocks.projectsOpts).toHaveBeenCalledWith(TEAM_ID, {
      enabled: false,
    });
  });

  it("shows loading placeholder and disables selector while projects load", () => {
    mocks.projectsState.isLoading = true;
    renderModal({ projectId: undefined });
    expect(screen.getByText("Loading projects...")).toBeTruthy();
    expect(
      screen.getByText("Loading projects...").closest("[data-disabled]")
    ).toBeTruthy();
    expect(
      screen
        .getByText("Loading projects...")
        .closest("[data-testid=select]")
        ?.getAttribute("data-disabled")
    ).toBe("true");
  });

  it("shows retry alert on project load error and retries", () => {
    mocks.projectsState.isError = true;
    renderModal({ projectId: undefined });
    expect(screen.queryByText("Select a project...")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.refetchProjects).toHaveBeenCalledTimes(1);
  });

  it("selecting a project enables the submit button", () => {
    mocks.projectsState.data = [
      { id: "p1", name: "One" },
      { id: "p9", name: "Nine" },
    ];
    renderModal({ projectId: undefined });
    expect(submitButton().hasAttribute("disabled")).toBe(true);
    fireEvent.change(titleInput(), { target: { value: "Hello" } });
    expect(submitButton().hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Nine" }));
    expect(submitButton().hasAttribute("disabled")).toBe(false);
    fireEvent.click(submitButton());
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "p9" }),
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  it("disables submit with empty or whitespace title", () => {
    renderModal();
    expect(submitButton().hasAttribute("disabled")).toBe(true);
    fireEvent.change(titleInput(), { target: { value: "   " } });
    expect(submitButton().hasAttribute("disabled")).toBe(true);
    fireEvent.change(titleInput(), { target: { value: "x" } });
    expect(submitButton().hasAttribute("disabled")).toBe(false);
  });

  it("disables submit and shows Creating... while pending", () => {
    mocks.isPending = true;
    renderModal();
    fireEvent.change(titleInput(), { target: { value: "x" } });
    expect(screen.getByText("Creating...")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Creating..." })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  it("generates a file name from the title", () => {
    renderModal();
    fireEvent.change(titleInput(), { target: { value: "My  Great: Title!" } });
    const fileInput = screen.getByLabelText(FILE_NAME_INPUT_LABEL);
    expect((fileInput as HTMLInputElement).value).toBe("my-great-title.md");
  });

  it("keeps the previous file name when title is cleared", () => {
    renderModal();
    fireEvent.change(titleInput(), { target: { value: "Abc" } });
    fireEvent.change(titleInput(), { target: { value: "  " } });
    expect(
      (screen.getByLabelText(FILE_NAME_INPUT_LABEL) as HTMLInputElement).value
    ).toBe("abc.md");
  });

  it("allows manual file name edits", () => {
    renderModal();
    fireEvent.change(screen.getByLabelText(FILE_NAME_INPUT_LABEL), {
      target: { value: "manual.md" },
    });
    expect(
      (screen.getByLabelText(FILE_NAME_INPUT_LABEL) as HTMLInputElement).value
    ).toBe("manual.md");
  });

  it("submits once a project is chosen from the selector", () => {
    mocks.projectsState.data = [{ id: "p9", name: "Nine" }];
    renderModal({ projectId: undefined });
    fireEvent.change(titleInput(), { target: { value: "T" } });
    fireEvent.click(screen.getByRole("button", { name: "Nine" }));
    fireEvent.click(submitButton());
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("submits PRD input with trimmed fields and repository selection", () => {
    mocks.members = [
      { user: { id: "u1", name: "Ann", email: "ann@example.com" } },
    ];
    renderModal();
    fireEvent.change(titleInput(), { target: { value: "  Spec One  " } });
    fireEvent.change(screen.getByLabelText("Content (optional)"), {
      target: { value: "  body  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "pick-repos" }));
    fireEvent.click(screen.getByRole("button", { name: APPROVER_BUTTON }));
    fireEvent.click(
      screen.getByRole("button", {
        name: ARTIFACT_STATUS_LABELS[DocumentStatus.Approved],
      })
    );
    fireEvent.click(submitButton());
    const input = mocks.mutate.mock.calls[0][0];
    expect(input).toEqual({
      projectId: PROJECT_ID,
      type: DocumentType.Prd,
      title: "Spec One",
      fileName: "-spec-one-.md",
      content: "body",
      approverId: "u1",
      status: DocumentStatus.Approved,
      repositorySelection: {
        primary: { fullName: "org/repo", branch: "main" },
        additional: [{ fullName: "org/other", branch: "dev" }],
      },
    });
    expect(input).not.toHaveProperty("sourceId");
  });

  it("omits branch, additional, fileName and approver when absent", () => {
    renderModal();
    fireEvent.change(titleInput(), { target: { value: "!!!" } });
    fireEvent.change(screen.getByLabelText(FILE_NAME_INPUT_LABEL), {
      target: { value: "   " },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "pick-repo-no-branch" })
    );
    fireEvent.click(submitButton());
    const input = mocks.mutate.mock.calls[0][0];
    expect(input.fileName).toBeUndefined();
    expect(input.approverId).toBeUndefined();
    expect(input.content).toBe("");
    expect(input.repositorySelection).toEqual({
      primary: { fullName: "org/repo" },
    });
    expect(input.repositorySelection).not.toHaveProperty("additional");
  });

  it("omits repositorySelection when no repo was picked or selection is null", () => {
    renderModal();
    fireEvent.change(titleInput(), { target: { value: "T" } });
    fireEvent.click(screen.getByRole("button", { name: "pick-null" }));
    fireEvent.click(submitButton());
    expect(mocks.mutate.mock.calls[0][0]).not.toHaveProperty(
      "repositorySelection"
    );
  });

  it("passes requirePrimary only for PRDs", () => {
    renderModal();
    expect(mocks.jobRepoProps.mock.calls.at(-1)?.[0].requirePrimary).toBe(true);
    mocks.jobRepoProps.mockClear();
    renderModal({ documentType: DocumentType.Feature });
    expect(mocks.jobRepoProps.mock.calls.at(-1)?.[0].requirePrimary).toBe(
      false
    );
  });

  it("calls handleClose and onSuccess after successful create", () => {
    mocks.mutate.mockImplementation(
      (_input: unknown, opts: { onSuccess: (d: Document) => void }) =>
        opts.onSuccess({ id: "new" } as Document)
    );
    const { onOpenChange, onSuccess } = renderModal();
    fireEvent.change(titleInput(), { target: { value: "T" } });
    fireEvent.click(submitButton());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSuccess).toHaveBeenCalledWith({ id: "new" });
    expect((titleInput() as HTMLInputElement).value).toBe("");
  });

  it("works without onSuccess callback", () => {
    mocks.mutate.mockImplementation(
      (_input: unknown, opts: { onSuccess: (d: Document) => void }) =>
        opts.onSuccess({ id: "new" } as Document)
    );
    const { onOpenChange } = renderModal({ onSuccess: undefined });
    fireEvent.change(titleInput(), { target: { value: "T" } });
    fireEvent.click(submitButton());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("cancel closes and resets the form, including selected project", () => {
    mocks.projectsState.data = [{ id: "p9", name: "Nine" }];
    const { onOpenChange } = renderModal({ projectId: undefined });
    fireEvent.change(titleInput(), { target: { value: "T" } });
    fireEvent.click(screen.getByRole("button", { name: "Nine" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect((titleInput() as HTMLInputElement).value).toBe("");
    expect(submitButton().hasAttribute("disabled")).toBe(true);
  });

  it("closing via Escape routes through handleClose", async () => {
    const { onOpenChange } = renderModal();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("reset restores status to DRAFT after Cancel", () => {
    renderModal();
    fireEvent.click(
      screen.getByRole("button", {
        name: ARTIFACT_STATUS_LABELS[DocumentStatus.Approved],
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const group = screen
      .getAllByTestId("select")
      .find((g) => g.getAttribute("data-value") === "DRAFT");
    expect(group).toBeTruthy();
  });

  it("uses document status options for non-Feature types", () => {
    renderModal();
    for (const s of DOCUMENT_STATUS_OPTIONS) {
      expect(
        screen.getAllByText(ARTIFACT_STATUS_LABELS[s as ArtifactStatus]).length
      ).toBeGreaterThan(0);
    }
  });

  it("uses issue status options for Feature type and hides PRD content fields", () => {
    renderModal({ documentType: DocumentType.Feature });
    for (const s of ISSUE_STATUS_OPTIONS) {
      expect(
        screen.getAllByText(ARTIFACT_STATUS_LABELS[s as ArtifactStatus]).length
      ).toBeGreaterThan(0);
    }
    expect(screen.queryByLabelText("Content (optional)")).toBeNull();
    expect(screen.queryByText("Upload .md")).toBeNull();
  });

  it("shows loading approver placeholder and disabled flag while users load", () => {
    mocks.isLoadingUsers = true;
    renderModal();
    expect(screen.getByTestId("approver-placeholder").textContent).toBe(
      "Loading users..."
    );
    expect(screen.getByTestId("approver-disabled").textContent).toBe("true");
  });

  it("shows default approver placeholder when users loaded", () => {
    renderModal();
    expect(screen.getByTestId("approver-placeholder").textContent).toBe(
      "Select approver..."
    );
    expect(screen.getByTestId("approver-disabled").textContent).toBe("false");
  });

  describe("PRD file upload", () => {
    function uploadFile(contents: string) {
      const input = screen.getByLabelText(
        "Upload markdown file for artifact content"
      );
      const file = new File([contents], "a.md", { type: "text/markdown" });
      Object.defineProperty(file, "text", {
        value: () => Promise.resolve(contents),
      });
      fireEvent.change(input, { target: { files: [file] } });
    }

    it("loads file content into the textarea", async () => {
      renderModal();
      uploadFile("# hi");
      await waitFor(() =>
        expect(
          (screen.getByLabelText("Content (optional)") as HTMLTextAreaElement)
            .value
        ).toBe("# hi")
      );
    });

    it("shows 'File is empty' for whitespace-only files", async () => {
      renderModal();
      uploadFile("   \n");
      expect(await screen.findByText("File is empty")).toBeTruthy();
      expect(
        (screen.getByLabelText("Content (optional)") as HTMLTextAreaElement)
          .value
      ).toBe("");
    });

    it("shows read failure from the file input", async () => {
      renderModal();
      const input = screen.getByLabelText(
        "Upload markdown file for artifact content"
      );
      const file = new File(["x"], "a.md");
      Object.defineProperty(file, "text", {
        value: () => Promise.reject(new Error("boom")),
      });
      fireEvent.change(input, { target: { files: [file] } });
      expect(
        await screen.findByText("Failed to read file. Please try again.")
      ).toBeTruthy();
    });

    it("Upload .md button opens the hidden input", () => {
      renderModal();
      const input = screen.getByLabelText(
        "Upload markdown file for artifact content"
      ) as HTMLInputElement;
      const click = vi
        .spyOn(input, "click")
        .mockImplementation(() => undefined);
      fireEvent.click(screen.getByRole("button", { name: UPLOAD_MD_BUTTON }));
      expect(click).toHaveBeenCalledTimes(1);
    });

    it("typing in the textarea updates content", () => {
      renderModal();
      fireEvent.change(screen.getByLabelText("Content (optional)"), {
        target: { value: "abc" },
      });
      expect(
        (screen.getByLabelText("Content (optional)") as HTMLTextAreaElement)
          .value
      ).toBe("abc");
    });
  });

  describe("implementation plan context source", () => {
    const prd = makeSource("a", DocumentType.Prd, {
      status: DocumentStatus.InReview,
      approver: { id: "u1" },
    });
    const feature = makeSource("b", DocumentType.Feature, {
      status: undefined,
      approver: { id: "missing" },
    });
    const plan = makeSource("c", DocumentType.ImplementationPlan);

    beforeEach(() => {
      mocks.artifacts = [prd, feature, plan];
      mocks.members = [
        { user: { id: "u1", name: "Ann", email: "ann@example.com" } },
      ];
    });

    function openPopover() {
      fireEvent.click(screen.getByRole("button", { name: "toggle-popover" }));
    }

    it("does not render context source for non-plan types", () => {
      renderModal({ documentType: DocumentType.Prd });
      expect(screen.queryByText("Context Source (optional)")).toBeNull();
    });

    it("enables document query only for plans with a project and open modal", () => {
      renderModal({ documentType: DocumentType.ImplementationPlan });
      expect(mocks.docsOpts).toHaveBeenCalledWith(PROJECT_ID, {
        enabled: true,
      });
      mocks.docsOpts.mockClear();
      renderModal({ documentType: DocumentType.Prd });
      expect(mocks.docsOpts).toHaveBeenCalledWith(PROJECT_ID, {
        enabled: false,
      });
    });

    it("lists only PRDs and Features with badge labels", () => {
      renderModal({ documentType: DocumentType.ImplementationPlan });
      openPopover();
      expect(screen.getByText("Title a")).toBeTruthy();
      expect(screen.getByText("Title b")).toBeTruthy();
      expect(screen.queryByText("Title c")).toBeNull();
      expect(
        screen.getByText(DOCUMENT_TYPE_BADGE_LABELS[DocumentType.Prd])
      ).toBeTruthy();
    });

    it("shows trigger placeholder, loading text and empty messages", () => {
      mocks.artifacts = [];
      renderModal({ documentType: DocumentType.ImplementationPlan });
      expect(screen.getByText("Select a PRD or issue…")).toBeTruthy();
      openPopover();
      expect(screen.getByTestId("cmd-empty").textContent).toBe(
        "No PRDs or issues in this project yet."
      );
    });

    it("shows Loading… while sources load", () => {
      mocks.artifacts = [];
      mocks.loadingSources = true;
      renderModal({ documentType: DocumentType.ImplementationPlan });
      expect(screen.getByText("Loading…")).toBeTruthy();
      openPopover();
      expect(screen.getByTestId("cmd-empty").textContent).toBe("Loading…");
    });

    it("selecting a PRD fills approver and status, closes popover, and submits sourceId", () => {
      renderModal({ documentType: DocumentType.ImplementationPlan });
      openPopover();
      fireEvent.click(screen.getByText("Title a"));
      expect(screen.getByTestId("approver-value").textContent).toBe("u1");
      expect(
        screen
          .getAllByTestId("select")
          .some((g) => g.getAttribute("data-value") === "IN_REVIEW")
      ).toBe(true);
      expect(screen.queryByLabelText("cmd-input")).toBeNull();
      expect(screen.getByText("Title a")).toBeTruthy();
      fireEvent.change(titleInput(), { target: { value: "Plan" } });
      fireEvent.click(submitButton(DocumentType.ImplementationPlan));
      expect(mocks.mutate.mock.calls[0][0].sourceId).toBe("a");
      expect(mocks.mutate.mock.calls[0][0].status).toBe("IN_REVIEW");
    });

    it("source with unknown approver and no status yields null approver and Draft", () => {
      renderModal({ documentType: DocumentType.ImplementationPlan });
      openPopover();
      fireEvent.click(screen.getByText("Title b"));
      expect(screen.getByTestId("approver-value").textContent).toBe("none");
      expect(
        screen
          .getAllByTestId("select")
          .some((g) => g.getAttribute("data-value") === DocumentStatus.Draft)
      ).toBe(true);
    });

    it("changing project clears the selected source", () => {
      mocks.projectsState.data = [
        { id: "p1", name: "One" },
        { id: "p2", name: "Two" },
      ];
      renderModal({
        documentType: DocumentType.ImplementationPlan,
        projectId: undefined,
      });
      fireEvent.click(screen.getByRole("button", { name: "One" }));
      openPopover();
      fireEvent.click(screen.getByText("Title a"));
      fireEvent.click(screen.getByRole("button", { name: "Two" }));
      expect(screen.getByText("Select a PRD or issue…")).toBeTruthy();
      fireEvent.change(titleInput(), { target: { value: "P" } });
      fireEvent.click(submitButton(DocumentType.ImplementationPlan));
      expect(mocks.mutate.mock.calls[0][0]).not.toHaveProperty("sourceId");
    });

    it("sourceId is not sent for non-plan types", () => {
      renderModal({ documentType: DocumentType.Prd });
      fireEvent.change(titleInput(), { target: { value: "P" } });
      fireEvent.click(submitButton());
      expect(mocks.mutate.mock.calls[0][0]).not.toHaveProperty("sourceId");
    });
  });
});
