import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import type { FixtureRequestContext } from "@repo/app/shared/storybook/fixture-fetch";
import { userKeys } from "@repo/app/users/hooks/use-users";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, userEvent, within } from "storybook/test";
import {
  createFullyPopulatedSessionsUsageFixture,
  createSessionTableRowFixture,
} from "./session-list-fixtures";
import { SessionsListSurfaceV2 } from "./sessions-list-surface-v2";
import { SessionsListSurfaceV2Preview } from "./sessions-list-surface-v2-demo";

const VIEWER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const OWNED_NAME = "session/mine-to-rename";
const EDIT_CONTROL = { name: `Edit session name for ${OWNED_NAME}` };

const STORY_ROWS = [
  createSessionTableRowFixture({
    id: "11111111-1111-4111-8111-000000000001",
    name: OWNED_NAME,
    status: "Active",
    user: { id: VIEWER_ID, name: "You" },
  }),
  createSessionTableRowFixture({
    id: "11111111-1111-4111-8111-000000000002",
    name: "session/not-mine",
    status: "Completed",
    user: { id: OTHER_ID, name: "A Teammate" },
  }),
  createSessionTableRowFixture({
    id: "11111111-1111-4111-8111-000000000003",
    name: "session/also-not-mine",
    status: "Failed",
    user: { id: OTHER_ID, name: "A Teammate" },
  }),
];

const STORY_USAGE = {
  ...createFullyPopulatedSessionsUsageFixture(),
  totalSessions: STORY_ROWS.length,
};

function acceptRename(context: FixtureRequestContext) {
  return { ok: true, received: context.body };
}

function refuseRename() {
  throw new Error("refused");
}

// No controls: these stories exercise fixed fixture rows and host-owned mutation states through the composed Sessions grid.
const meta = {
  title: "Composites/Artifacts/Sessions/Sessions List/Session Inline Rename",
  tags: ["stable"],
  component: SessionsListSurfaceV2,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof SessionsListSurfaceV2>;

export default meta;

type Story = StoryObj<typeof meta>;

const STORY_ARGS = { rows: STORY_ROWS, usage: STORY_USAGE } as const;

function renderGrid() {
  return (
    <SessionsListSurfaceV2Preview
      rows={STORY_ROWS}
      totalRows={STORY_ROWS.length}
      usage={STORY_USAGE}
    />
  );
}

function appCore(respond: (context: FixtureRequestContext) => unknown) {
  return {
    appCore: {
      apiRoutes: [
        { method: "PATCH" as const, path: "/agent-sessions/*", respond },
      ],
      queryData: [[userKeys.currentUser(), { id: VIEWER_ID }]],
    },
  };
}

export const OwnerSeesTheControl: Story = {
  args: STORY_ARGS,
  parameters: appCore(acceptRename),
  render: () => renderGrid(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", EDIT_CONTROL)).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", {
        name: "Edit session name for session/not-mine",
      })
    ).toBeNull();
  },
};

export const EditorOpenOnTheLeadCell: Story = {
  args: STORY_ARGS,
  parameters: appCore(acceptRename),
  render: () => renderGrid(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", EDIT_CONTROL));
    await expect(screen.getByRole("textbox", EDIT_CONTROL)).toHaveValue(
      OWNED_NAME
    );
  },
};

export const CommittedRename: Story = {
  args: STORY_ARGS,
  parameters: appCore(acceptRename),
  render: () => renderGrid(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", EDIT_CONTROL));
    const field = screen.getByRole("textbox", EDIT_CONTROL);
    await userEvent.clear(field);
    await userEvent.type(field, "renamed in storybook{Enter}");
    await expect(canvas.getByText("renamed in storybook")).toBeInTheDocument();
  },
};

export const RefusedRenameRetainsDraft: Story = {
  name: "Refused Rename Retains Draft",
  args: STORY_ARGS,
  parameters: appCore(refuseRename),
  render: () => renderGrid(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", EDIT_CONTROL));
    const field = screen.getByRole("textbox", EDIT_CONTROL);
    await userEvent.clear(field);
    await userEvent.type(field, "never lands{Enter}");
    await expect(field).toHaveValue("never lands");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(
      INLINE_EDIT_SAVE_ERROR_MESSAGE
    );
    await expect(
      screen.getByRole("alert", { name: INLINE_EDIT_SAVE_ERROR_MESSAGE })
    ).toBeInTheDocument();
  },
};
