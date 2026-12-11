import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MoveEntityDialog } from "../move-entity-dialog";
import {
  moveButton,
  openPicker,
  PROJECTS,
  pickProject,
  renderDialog,
  selectionReceipt,
} from "./support/move-entity-dialog-harness";

/**
 * ISS-14491 E (Daveth Oakhurst, 2026-11-24: "option 2", and "make sure we have
 * tests around this so it passes edge cases and so nobody breaks this in the
 * future"): the Move dialog leaves a destination out only when every selected
 * row is already in it, and its toast counts only the rows that moved.
 */

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastInfo = vi.fn();

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  }),
}));

vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => ({
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  }),
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

type Entity = { id: string; projectId: string | null };

/** The destinations the open picker offers, by name. */
async function offeredProjects(user: ReturnType<typeof userEvent.setup>) {
  await openPicker(user);
  await screen.findAllByRole("option");
  return PROJECTS.map(({ name }) => name).filter(
    (name) => screen.queryByRole("option", { name }) !== null
  );
}

function renderEntities(entities: Entity[], currentProjectId?: string) {
  return renderDialog(
    <MoveEntityDialog
      currentProjectId={currentProjectId}
      entities={entities}
      onOpenChange={vi.fn()}
      open
    />
  );
}

describe("ISS-14491 E Move dialog destinations and count", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockResolvedValue(PROJECTS);
  });

  afterEach(() => {
    cleanup();
  });

  it("E lists the project of a row when the rest of the selection has no project", async () => {
    const user = userEvent.setup({ delay: null });
    renderEntities([
      { id: "doc-1", projectId: "p-alpha" },
      { id: "doc-2", projectId: null },
    ]);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());

    expect(await offeredProjects(user)).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("E hides nothing for a selection with no project and no current project", async () => {
    const user = userEvent.setup({ delay: null });
    renderEntities([
      { id: "doc-1", projectId: null },
      { id: "doc-2", projectId: null },
    ]);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());

    expect(await offeredProjects(user)).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  // The dialog's existing fallback (main): a row with no project counts as the
  // dialog's current project.
  it("E counts rows with no project as the current project, as main does", async () => {
    const user = userEvent.setup({ delay: null });
    renderEntities(
      [
        { id: "doc-1", projectId: null },
        { id: "doc-2", projectId: null },
      ],
      "p-beta"
    );
    await waitFor(() => expect(mockGet).toHaveBeenCalled());

    expect(await offeredProjects(user)).toEqual(["Alpha", "Gamma"]);
  });

  it("E recomputes the hidden project when the selection changes while open", async () => {
    const user = userEvent.setup({ delay: null });
    const { rerender } = renderEntities([
      { id: "doc-1", projectId: "p-alpha" },
      { id: "doc-2", projectId: "p-alpha" },
    ]);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    expect(await offeredProjects(user)).toEqual(["Beta", "Gamma"]);
    await user.keyboard("{Escape}");

    rerender(
      <MoveEntityDialog
        entities={[
          { id: "doc-1", projectId: "p-alpha" },
          { id: "doc-2", projectId: "p-beta" },
        ]}
        onOpenChange={vi.fn()}
        open
      />
    );

    expect(await offeredProjects(user)).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("E counts the rows that moved, not the rows selected, in the existing toast", async () => {
    const user = userEvent.setup({ delay: null });
    renderEntities([
      { id: "doc-1", projectId: "p-alpha" },
      { id: "doc-2", projectId: "p-alpha" },
      { id: "doc-3", projectId: "p-beta" },
    ]);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    // doc-3 is already in Beta: the server reports only the two that moved.
    mockPost.mockResolvedValue(selectionReceipt(["doc-1", "doc-2"]));

    await pickProject(user, "Beta");
    await user.click(moveButton());

    await waitFor(() =>
      expect(mockToastSuccess).toHaveBeenCalledWith(
        "Moved 2 items successfully"
      )
    );
  });

  it("E names the one row that moved in the singular", async () => {
    const user = userEvent.setup({ delay: null });
    renderEntities([
      { id: "doc-1", projectId: "p-beta" },
      { id: "doc-2", projectId: "p-alpha" },
    ]);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    // doc-1 is already in Beta: the server reports only doc-2.
    mockPost.mockResolvedValue(selectionReceipt(["doc-2"]));

    await pickProject(user, "Beta");
    await user.click(moveButton());

    await waitFor(() =>
      expect(mockToastSuccess).toHaveBeenCalledWith("Moved 1 item successfully")
    );
  });

  it("E says the rows are already in the project when no row moved", async () => {
    const user = userEvent.setup({ delay: null });
    renderEntities([
      { id: "doc-1", projectId: "p-alpha" },
      { id: "doc-2", projectId: "p-beta" },
    ]);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    mockPost.mockResolvedValue(selectionReceipt([]));

    await pickProject(user, "Beta");
    await user.click(moveButton());

    await waitFor(() =>
      expect(mockToastInfo).toHaveBeenCalledWith("Already in that project")
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });
});
