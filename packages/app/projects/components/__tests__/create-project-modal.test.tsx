import { Priority } from "@repo/api/src/types/common";
import type { CreateProjectInput } from "@repo/api/src/types/project";
import { ApproverRole, type User } from "@repo/api/src/types/user";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createWrapper } from "../../../shared/test-utils";
import { CreateProjectModal } from "../create-project-modal";

const mockUseCurrentUser = vi.fn<() => { data: User | undefined }>();

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => mockUseCurrentUser(),
}));

vi.mock("@repo/app/teams/hooks/use-team-members", () => ({
  useTeamMembers: () => ({ members: [], isLoading: false, error: null }),
}));

const TEAM_ID = "team-1";
const TITLE = "Create Project";

function makeUser(id: string): User {
  return {
    id,
    clerkId: `clerk-${id}`,
    organizationId: "org-1",
    email: `${id}@example.com`,
    firstName: "Ada",
    lastName: "Lovelace",
    avatarUrl: null,
    phoneNumber: null,
    role: ApproverRole.Engineer,
    linearId: null,
    slackId: null,
    githubUsername: null,
    active: true,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

function nameInput(): HTMLElement {
  return screen.getByPlaceholderText("Enter project name");
}

function submitButton(): HTMLElement {
  return screen.getByRole("button", { name: "Create Project" });
}

function renderUncontrolled(
  onCreateProject?: (project: CreateProjectInput) => unknown
) {
  render(
    <CreateProjectModal
      onCreateProject={onCreateProject}
      teamId={TEAM_ID}
      teamName="Core"
    />,
    { wrapper: createWrapper() }
  );
  fireEvent.click(screen.getByRole("button", { name: "Add Project" }));
}

describe("CreateProjectModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseCurrentUser.mockReturnValue({ data: makeUser("user-1") });
  });

  test("disables submit until the trimmed name is non-empty", () => {
    renderUncontrolled(vi.fn());
    expect(submitButton()).toBeDisabled();
    fireEvent.change(nameInput(), { target: { value: "   " } });
    expect(submitButton()).toBeDisabled();
    fireEvent.change(nameInput(), { target: { value: "P" } });
    expect(submitButton()).toBeEnabled();
  });

  test("submits trimmed fields with the current user as assignee, then closes", async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    renderUncontrolled(onCreate);
    fireEvent.change(nameInput(), { target: { value: "  Alpha  " } });
    fireEvent.change(
      screen.getByPlaceholderText("Enter project description (optional)"),
      { target: { value: "   " } }
    );
    fireEvent.click(submitButton());

    await waitFor(() =>
      expect(screen.queryByText(TITLE, { selector: "h2" })).toBeNull()
    );
    expect(onCreate).toHaveBeenCalledWith({
      name: "Alpha",
      description: undefined,
      priority: Priority.Medium,
      assigneeId: "user-1",
      targetDate: null,
      teamIds: [TEAM_ID],
    });
  });

  test("keeps a non-blank description and omits assignee when no current user", async () => {
    mockUseCurrentUser.mockReturnValue({ data: undefined });
    const onCreate = vi.fn().mockResolvedValue(undefined);
    renderUncontrolled(onCreate);
    fireEvent.change(nameInput(), { target: { value: "Beta" } });
    fireEvent.change(
      screen.getByPlaceholderText("Enter project description (optional)"),
      { target: { value: " Notes " } }
    );
    fireEvent.click(submitButton());

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate.mock.calls[0]?.[0]).toMatchObject({
      description: "Notes",
      assigneeId: undefined,
    });
  });

  test("stays open with input retained when creation rejects", async () => {
    const onCreate = vi.fn().mockRejectedValue(new Error("boom"));
    renderUncontrolled(onCreate);
    fireEvent.change(nameInput(), { target: { value: "Gamma" } });
    fireEvent.click(submitButton());

    await waitFor(() => expect(submitButton()).toBeEnabled());
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(screen.getByText(TITLE, { selector: "h2" })).toBeTruthy();
    expect(nameInput()).toHaveValue("Gamma");
  });

  test("shows the pending label and ignores a second submit while creating", async () => {
    let resolve: () => void = () => undefined;
    const onCreate = vi.fn(
      () =>
        new Promise<void>((r) => {
          resolve = r;
        })
    );
    renderUncontrolled(onCreate);
    fireEvent.change(nameInput(), { target: { value: "Delta" } });
    fireEvent.click(submitButton());

    const pending = await screen.findByRole("button", { name: "Creating..." });
    expect(pending).toBeDisabled();
    const form = pending.closest("form");
    if (!form) {
      throw new Error("form not found");
    }
    fireEvent.submit(form);
    expect(onCreate).toHaveBeenCalledTimes(1);

    resolve();
    await waitFor(() =>
      expect(screen.queryByText(TITLE, { selector: "h2" })).toBeNull()
    );
  });

  test("closes after submit when no create handler is passed", async () => {
    renderUncontrolled();
    fireEvent.change(nameInput(), { target: { value: "Eps" } });
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(screen.queryByText(TITLE, { selector: "h2" })).toBeNull()
    );
  });

  test("controlled: cancel reports close and reopening re-seeds the assignee", async () => {
    const onOpenChange = vi.fn();
    const onCreate = vi.fn().mockResolvedValue(undefined);
    const Wrapper = createWrapper();
    const view = (open: boolean) => (
      <Wrapper>
        <CreateProjectModal
          onCreateProject={onCreate}
          onOpenChange={onOpenChange}
          open={open}
          teamId={TEAM_ID}
          teamName="Core"
        />
      </Wrapper>
    );
    const { rerender } = render(view(true));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    rerender(view(false));
    mockUseCurrentUser.mockReturnValue({ data: makeUser("user-2") });
    rerender(view(true));
    fireEvent.change(nameInput(), { target: { value: "Zeta" } });
    fireEvent.click(submitButton());

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate.mock.calls[0]?.[0]).toMatchObject({ assigneeId: "user-2" });
  });
});
