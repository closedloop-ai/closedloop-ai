import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { ApproverRole, type User } from "@repo/api/src/types/user";
import {
  assertRenderedCreationViewport,
  CreationStoryViewport,
} from "@repo/app/shared/components/artifact-creation/creation-story-viewport";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { Button } from "@repo/design-system/components/ui/button";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { DocumentCreationDialog } from "./document-creation-dialog";

const STATUS_DRAFT_TRIGGER = /^In progress, Drafting$/;
const STATUS_IN_REVIEW_TRIGGER = /^In review$/;

const OWNER_TRIGGER = /^Owner: Pascoe Birchall$/;

const DocumentCreateOutcome = {
  Succeed: "succeed",
  Fail: "fail",
  Pending: "pending",
} as const;
type DocumentCreateOutcome =
  (typeof DocumentCreateOutcome)[keyof typeof DocumentCreateOutcome];

const REFUSAL = "Only admins can create documents here";
const CREATED_AT = new Date("2026-10-12T09:00:00.000Z");

const OWNER: User = {
  active: true,
  avatarUrl: null,
  clerkId: "clerk-pascoe",
  createdAt: CREATED_AT,
  email: "person-65762bc9@example.com",
  firstName: "Pascoe",
  githubUsername: null,
  id: "user-pascoe",
  lastName: "Birchall",
  linearId: null,
  organizationId: "org_test",
  phoneNumber: null,
  role: ApproverRole.Engineer,
  slackId: null,
  updatedAt: CREATED_AT,
};

function documentCreationRoutes(
  outcome: DocumentCreateOutcome
): FixtureRoute[] {
  const create: FixtureRoute = {
    method: "POST",
    path: "/documents",
    respond: () =>
      makeArtifact({
        id: "doc-created",
        slug: "DOC-310",
        type: DocumentType.Doc,
      }),
  };
  if (outcome === DocumentCreateOutcome.Pending) {
    create.respond = () => new Promise(() => undefined);
  }
  if (outcome === DocumentCreateOutcome.Fail) {
    create.status = 403;
    create.error = REFUSAL;
  }
  return [
    { method: "GET", path: "/users", respond: () => [OWNER] },
    { method: "GET", path: "/me", respond: () => OWNER },
    create,
  ];
}

function DocumentCreationFixture({
  initialStatus,
}: Readonly<{
  initialStatus: DocumentStatus;
  outcome: DocumentCreateOutcome;
}>) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button onClick={() => setOpen(true)} type="button">
        Add document
      </Button>
      <DocumentCreationDialog
        initialStatus={initialStatus}
        onOpenChange={setOpen}
        open={open}
      />
    </>
  );
}

const meta = {
  title:
    "Composites/Artifacts/Documents/Documents List/Document Creation Dialog",
  component: DocumentCreationFixture,
  tags: ["preview"],
  args: {
    initialStatus: DocumentStatus.Draft,
    outcome: DocumentCreateOutcome.Succeed,
  },
  argTypes: {
    initialStatus: {
      control: "select",
      options: [
        "DRAFT",
        "IN_REVIEW",
        "CHANGES_REQUESTED",
        "APPROVED",
        "EXECUTED",
        "OBSOLETE",
      ],
      description: "Header create starts at Draft; a board lane at its own.",
    },
    outcome: {
      control: "inline-radio",
      options: ["succeed", "fail", "pending"],
      description: "What the Document creation API answers.",
    },
  },
  parameters: {
    layout: "fullscreen",
    appCoreFromArgs: ({ outcome }: { outcome?: DocumentCreateOutcome }) => ({
      apiRoutes: documentCreationRoutes(
        outcome ?? DocumentCreateOutcome.Succeed
      ),
    }),
  },
} satisfies Meta<typeof DocumentCreationFixture>;

export default meta;
type Story = StoryObj<typeof meta>;

const TITLE_FIELD = "Document title";

function page(canvasElement: HTMLElement) {
  return within(canvasElement.ownerDocument.body);
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await waitFor(() =>
      expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveFocus()
    );
    await expect(
      body.getByRole("button", { name: STATUS_DRAFT_TRIGGER })
    ).toHaveTextContent("Draft");
    await waitFor(() =>
      expect(
        body.getByRole("button", { name: OWNER_TRIGGER })
      ).toHaveTextContent("Pascoe Birchall")
    );
    await expect(
      body.queryByRole("button", { name: "Set artifact type… Required" })
    ).toBeNull();
  },
};

export const ErrorRetry: Story = {
  name: "Error",
  args: { outcome: DocumentCreateOutcome.Fail },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.type(
      body.getByRole("textbox", { name: TITLE_FIELD }),
      "Team Handbook"
    );
    await userEvent.click(
      body.getByRole("button", { name: "Create document" })
    );
    await expect(await body.findByText(REFUSAL)).toBeVisible();
    await expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveValue(
      "Team Handbook"
    );
    await expect(body.getByRole("button", { name: "Try again" })).toBeEnabled();
  },
};

export const Submitting: Story = {
  args: { outcome: DocumentCreateOutcome.Pending },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.type(
      body.getByRole("textbox", { name: TITLE_FIELD }),
      "Team Handbook"
    );
    await userEvent.click(
      body.getByRole("button", { name: "Create document" })
    );
    await expect(
      await body.findByRole("button", { name: "Creating..." })
    ).toBeDisabled();
  },
};

export const LaneStatus: Story = {
  args: { initialStatus: DocumentStatus.InReview },
  play: async ({ canvasElement }) => {
    await expect(
      page(canvasElement).getByRole("button", {
        name: STATUS_IN_REVIEW_TRIGGER,
      })
    ).toHaveTextContent("In review");
  },
};

export const UnsavedClose: Story = {
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.type(
      body.getByRole("textbox", { name: TITLE_FIELD }),
      "Team Handbook"
    );
    await userEvent.keyboard("{Escape}");
    await expect(
      await body.findByRole("dialog", { name: "Discard this document?" })
    ).toBeVisible();
    await userEvent.click(body.getByRole("button", { name: "Keep editing" }));
    await expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveValue(
      "Team Handbook"
    );
  },
};

export const Mobile: Story = {
  globals: { viewport: { value: CreationStoryViewport.Mobile } },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    assertRenderedCreationViewport(
      CreationStoryViewport.Mobile,
      body.getByRole("dialog")
    );
    await expect(
      body.getByRole("textbox", { name: TITLE_FIELD })
    ).toBeVisible();
    await expect(
      body.getByRole("button", { name: "Create document" })
    ).toBeVisible();
    await expect(
      body.getByRole("button", { name: STATUS_DRAFT_TRIGGER })
    ).toBeVisible();
    const createMore = body.getByRole("switch", { name: "Create more" });
    await userEvent.click(createMore);
    await expect(createMore).toBeChecked();
  },
};

export const DefaultDark: Story = {
  ...Default,
  globals: { theme: "dark" },
};
