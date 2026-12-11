import type { BasicUser } from "@repo/api/src/types/user";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { hoverAvatar } from "@repo/design-system/__tests__/support/avatar-hover";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import {
  USER_SELECT_LOADING_LABEL,
  type User,
} from "@repo/design-system/components/ui/user-select-popover";
import { render as renderBare, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtifactListCell } from "../artifact-list-cells";
import { ArtifactOwnerEditor } from "../artifact-owner-editor";

const OWNER: BasicUser = {
  id: "user-1",
  email: "avery@example.test",
  firstName: "Avery",
  lastName: "Example",
  avatarUrl: null,
};
const OWNER_NAME = "Avery Example";
const TEAMMATE: User = { id: "user-2", name: "Blake Example" };
const USERS: User[] = [{ id: OWNER.id, name: OWNER_NAME }, TEAMMATE];
const TEAMMATE_OPTION = /Blake Example$/;
const CLEAR_ITEM_NAME = "Clear selection";

afterEach(() => {
  vi.useRealTimers();
});

describe("ArtifactOwnerEditor", () => {
  it("renders no picker when the host passes users but no onSelect", () => {
    render(<ArtifactOwnerEditor owner={null} users={USERS} />);

    expect(screen.getByText(UNASSIGNED_ASSIGNEE_LABEL)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("hands the chosen user to onSelect", async () => {
    const onSelect = vi.fn();
    render(
      <ArtifactOwnerEditor onSelect={onSelect} owner={OWNER} users={USERS} />
    );

    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: `Owner: ${OWNER_NAME}` })
    );
    await user.click(
      await screen.findByRole("option", { name: TEAMMATE_OPTION })
    );

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(TEAMMATE);
  });

  it("hands null to onSelect when the owner is cleared", async () => {
    const onSelect = vi.fn();
    render(
      <ArtifactOwnerEditor onSelect={onSelect} owner={OWNER} users={USERS} />
    );

    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: `Owner: ${OWNER_NAME}` })
    );
    await user.click(
      await screen.findByRole("option", { name: CLEAR_ITEM_NAME })
    );

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("AC-1 keeps the default clear action but hides it for a required owner", async () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <ArtifactOwnerEditor onSelect={onSelect} owner={OWNER} users={USERS} />
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: `Owner: ${OWNER_NAME}` })
    );
    expect(
      screen.getByRole("option", { name: CLEAR_ITEM_NAME })
    ).toBeInTheDocument();

    rerender(
      <AppCoreStoryProviders>
        <ArtifactOwnerEditor
          clearable={false}
          onSelect={onSelect}
          owner={OWNER}
          users={USERS}
        />
      </AppCoreStoryProviders>
    );
    expect(screen.queryByRole("option", { name: CLEAR_ITEM_NAME })).toBeNull();
    await user.click(screen.getByRole("option", { name: TEAMMATE_OPTION }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(TEAMMATE);
  });

  it("AC-1 shows a pending owner instead of claiming Unassigned", () => {
    render(
      <ArtifactOwnerEditor
        loading
        onSelect={vi.fn()}
        owner={null}
        users={USERS}
      />
    );
    expect(
      screen.getByRole("button", {
        name: `Owner: ${USER_SELECT_LOADING_LABEL}`,
      })
    ).toBeInTheDocument();
    expect(screen.queryByText(UNASSIGNED_ASSIGNEE_LABEL)).toBeNull();
  });
});

describe("ArtifactListCell owner column", () => {
  it("writes the picked owner's id against the row's document", async () => {
    const onUpdateAssignee = vi.fn();
    const document = createMockDocument({
      assignee: OWNER,
      assigneeId: OWNER.id,
    });
    render(
      <TooltipProvider>
        <ArtifactListCell
          columnId="owner"
          document={document}
          editHandlers={{ onUpdateAssignee, teamMembers: USERS }}
        />
      </TooltipProvider>
    );

    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: `Owner: ${OWNER_NAME}` })
    );
    await user.click(
      await screen.findByRole("option", { name: TEAMMATE_OPTION })
    );

    expect(onUpdateAssignee).toHaveBeenCalledExactlyOnceWith(
      document.id,
      TEAMMATE.id
    );
  });
});

describe("owner avatar hover (ISS-14627)", () => {
  it.each([
    ["read-only", {}],
    ["editable", { onSelect: vi.fn(), users: USERS }],
  ])("names the owner once on the %s avatar", (_label, editProps) => {
    vi.useFakeTimers();
    render(<ArtifactOwnerEditor owner={OWNER} {...editProps} />);

    const avatar = document.querySelector('[data-slot="avatar"]');
    if (!avatar) {
      throw new Error("no owner avatar rendered");
    }
    hoverAvatar(avatar);

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(OWNER_NAME);
  });

  it("opens no Unassigned tooltip while the owner is still loading", () => {
    vi.useFakeTimers();
    render(<ArtifactOwnerEditor loading owner={null} />);

    const avatar = document.querySelector('[data-slot="avatar"]');
    if (!avatar) {
      throw new Error("no owner avatar rendered");
    }
    hoverAvatar(avatar);

    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

function render(ui: ReactNode) {
  return renderBare(<AppCoreStoryProviders>{ui}</AppCoreStoryProviders>);
}
