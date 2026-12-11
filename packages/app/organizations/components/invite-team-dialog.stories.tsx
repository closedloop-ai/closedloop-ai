import type {
  InviteMembersInput,
  InviteMembersResponse,
} from "@repo/api/src/types/onboarding";
import { InviteMemberStatus } from "@repo/api/src/types/onboarding";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { FixtureRoute } from "../../shared/storybook/fixture-fetch";
import { InviteTeamDialog } from "./invite-team-dialog";

const SEND_ONE_BUTTON_NAME = "Send 1 invitation";
const FIRST_EMAIL = "diego@brightloop.dev";
const SECOND_EMAIL = "sana@brightloop.dev";
const REJECTED_EMAIL = "priya.nair@northlane.io";

const EMAIL_ADDRESS_LABEL_PATTERN = /^Email address/;
const REMOVE_EMAIL_ROW_BUTTON_PATTERN = /^Remove email row/;

const meta = {
  title: "Composites v1.0/Organizations/Invite Team Dialog",
  component: InviteTeamDialog,
  tags: ["deprecated", "autodocs"],
  args: {
    open: true,
  },
} satisfies Meta<typeof InviteTeamDialog>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await expect(await body.findByRole("dialog")).toBeVisible();
    await expect(body.getByText("Invite your team")).toBeVisible();
    await expect(body.getAllByLabelText("Email address")).toHaveLength(1);
    await expect(
      body.getByRole("button", { name: "Send invitations" })
    ).toBeDisabled();
  },
};

export const AddAndRemoveRows: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const rows = () => body.getAllByLabelText(EMAIL_ADDRESS_LABEL_PATTERN);

    await userEvent.click(body.getByRole("button", { name: "Add another" }));
    await expect(rows()).toHaveLength(2);
    await expect(
      body.getByLabelText("Email address, row 1")
    ).toBeInTheDocument();
    await expect(
      body.getByLabelText("Email address, row 2")
    ).toBeInTheDocument();

    await userEvent.type(rows()[0], FIRST_EMAIL);
    await userEvent.type(rows()[1], SECOND_EMAIL);
    await expect(
      body.getByRole("button", { name: "Send 2 invitations" })
    ).toBeEnabled();

    const removeButtons = body.getAllByRole("button", {
      name: REMOVE_EMAIL_ROW_BUTTON_PATTERN,
    });
    await userEvent.click(removeButtons[0]);

    await expect(rows()).toHaveLength(1);
    await expect(rows()[0]).toHaveValue(SECOND_EMAIL);
    await expect(body.getByLabelText("Email address")).toBeInTheDocument();
    await expect(
      body.queryAllByRole("button", { name: REMOVE_EMAIL_ROW_BUTTON_PATTERN })
    ).toHaveLength(0);
    await expect(
      body.getByRole("button", { name: SEND_ONE_BUTTON_NAME })
    ).toBeEnabled();
  },
};

export const Sending: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "POST",
          path: "/organizations/invitations",
          respond: neverSettles,
        },
      ] satisfies FixtureRoute[],
    },
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const emailInput = body.getByLabelText("Email address");
    await userEvent.type(emailInput, REJECTED_EMAIL);

    const sendButton = body.getByRole("button", {
      name: SEND_ONE_BUTTON_NAME,
    });
    await userEvent.click(sendButton);

    await waitFor(() => expect(sendButton).toBeDisabled());
    await expect(emailInput).toBeDisabled();
    await expect(
      body.getByRole("button", { name: "Add another" })
    ).toBeDisabled();
    await expect(
      canvasElement.ownerDocument.body.querySelector(".animate-spin")
    ).toBeInTheDocument();
  },
};

export const InvitesRejected: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "POST",
          path: "/organizations/invitations",
          respond: rejectAllInvites,
        },
      ] satisfies FixtureRoute[],
    },
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const emailInput = body.getByLabelText("Email address");
    await userEvent.type(emailInput, REJECTED_EMAIL);
    await userEvent.click(
      body.getByRole("button", { name: SEND_ONE_BUTTON_NAME })
    );

    await expect(
      await body.findByText(`Failed to invite: ${REJECTED_EMAIL}`)
    ).toBeVisible();
    await expect(emailInput).toHaveValue(REJECTED_EMAIL);
  },
};

function neverSettles(): Promise<never> {
  return new Promise<never>(() => undefined);
}

function rejectAllInvites({ body }: { body: unknown }): InviteMembersResponse {
  const input = (body ?? {}) as InviteMembersInput;
  return {
    invited: 0,
    results: input.emailAddresses.map((email) => ({
      email,
      reason: "Domain not allowed by this organization's SSO policy.",
      status: InviteMemberStatus.Failed,
    })),
  };
}
