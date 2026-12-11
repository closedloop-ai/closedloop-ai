import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  ArtifactCreationStoryHost,
  CreationOutcome,
  FIXTURE_CREATE_FAILURE,
  FIXTURE_PERMISSION_FAILURE,
} from "./artifact-creation-story-fixtures";
import {
  assertRenderedCreationViewport,
  CreationStoryViewport,
} from "./creation-story-viewport";

const meta = {
  title: "Composites/Shared/Artifact List/Artifact Creation Dialog",
  component: ArtifactCreationStoryHost,
  tags: ["stable"],
  args: {
    outcome: CreationOutcome.Succeed,
    failureMessage: FIXTURE_CREATE_FAILURE,
    initialTitle: "",
    initialBody: "",
    initialValues: { owner: "Ottilie Eastwick" },
    readOnly: false,
    defaultExpanded: false,
    createMore: false,
    startOpen: true,
    onCreated: fn(),
  },
  argTypes: {
    outcome: {
      control: "inline-radio",
      options: ["succeed", "fail", "pending"],
      description: "What the create request does when submitted.",
    },
    failureMessage: {
      control: "text",
      description: "The server's sentence when the create fails.",
    },
    initialTitle: { control: "text" },
    initialBody: { control: "text" },
    initialValues: {
      control: false,
      description: "Starting field values; set per story.",
    },
    readOnly: {
      control: "boolean",
      description: "Owner and repository fixed by the launch context.",
    },
    defaultExpanded: { control: "boolean" },
    createMore: { control: "boolean" },
    startOpen: {
      control: "boolean",
      description: "Opened on mount, or waiting on Add artifact.",
    },
    confirmDiscard: {
      control: "boolean",
      description: "Asks before closing over unsaved input.",
    },
    onCreated: { control: false, description: "See the Actions panel." },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ArtifactCreationStoryHost>;

export default meta;
type Story = StoryObj<typeof meta>;

const TITLE_FIELD = "Artifact title";
const CREATE = "Create artifact";
const TYPE_PICKER = "Set artifact type… Required";
const FILLED_TITLE = "Artifact intake checklist";
const FILLED_BODY =
  "Collect the review steps every new artifact goes through before it is shared.";

const DOCUMENT_OPTION = /Document/;
const ISSUE_OPTION = /Issue/;

function page(canvasElement: HTMLElement) {
  return within(canvasElement.ownerDocument.body);
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await waitFor(() =>
      expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveFocus()
    );
    await expect(body.getByRole("button", { name: CREATE })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  },
};

export const ErrorRetry: Story = {
  name: "Error",
  args: {
    outcome: CreationOutcome.Fail,
    initialTitle: FILLED_TITLE,
    initialValues: { "artifact-type": "Issue", owner: "Ottilie Eastwick" },
  },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await expect(await body.findByText(FIXTURE_CREATE_FAILURE)).toBeVisible();
    await expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveValue(
      FILLED_TITLE
    );
    await expect(body.getByRole("button", { name: "Try again" })).toBeEnabled();
  },
};

export const NoPermission: Story = {
  args: {
    outcome: CreationOutcome.Fail,
    failureMessage: FIXTURE_PERMISSION_FAILURE,
    initialTitle: FILLED_TITLE,
    initialValues: { "artifact-type": "Document", owner: "Ottilie Eastwick" },
  },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await expect(
      await body.findByText(FIXTURE_PERMISSION_FAILURE)
    ).toBeVisible();
  },
};

export const Submitting: Story = {
  args: {
    outcome: CreationOutcome.Pending,
    initialTitle: FILLED_TITLE,
    initialValues: { "artifact-type": "Issue", owner: "Ottilie Eastwick" },
  },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await expect(
      await body.findByRole("button", { name: "Creating..." })
    ).toBeDisabled();
    await expect(
      body.getByRole("button", { name: "Close creator" })
    ).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    await expect(body.getByRole("dialog")).toBeVisible();
  },
};

export const Filled: Story = {
  args: {
    initialTitle: FILLED_TITLE,
    initialBody: FILLED_BODY,
    initialValues: {
      "artifact-type": "Document",
      owner: "Pascoe Birchall",
      repository: "closedloop-ai",
      tags: ["Foundations", "Product"],
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      page(canvasElement).getByRole("button", { name: CREATE })
    ).toHaveAttribute("aria-disabled", "false");
  },
};

/**
 * A title alone does not unlock Create. Clicking the held Create counts as a
 * submit attempt (ISS-14493 IL-7): the missing artifact type turns red and
 * nothing is created. Choosing the type unlocks Create.
 */
export const Validation: Story = {
  args: { initialTitle: FILLED_TITLE },
  play: async ({ args, canvasElement }) => {
    const body = page(canvasElement);
    const create = body.getByRole("button", { name: CREATE });
    await expect(create).toHaveAttribute("aria-disabled", "true");
    await expect(
      body.getByRole("button", { name: TYPE_PICKER })
    ).not.toHaveClass("text-destructive");
    await userEvent.click(create);
    await expect(body.getByRole("button", { name: TYPE_PICKER })).toHaveClass(
      "text-destructive"
    );
    await expect(args.onCreated).not.toHaveBeenCalled();
    await userEvent.click(body.getByRole("button", { name: TYPE_PICKER }));
    await userEvent.click(
      await body.findByRole("option", { name: ISSUE_OPTION })
    );
    await userEvent.keyboard("{Escape}");
    await expect(body.getByRole("button", { name: CREATE })).toHaveAttribute(
      "aria-disabled",
      "false"
    );
  },
};

export const Duplicate: Story = {
  args: {
    initialTitle: FILLED_TITLE,
    initialBody: FILLED_BODY,
    initialValues: {
      "artifact-type": "Document",
      owner: "Sam Chen",
      tags: ["Research"],
    },
  },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    const title = body.getByRole("textbox", { name: TITLE_FIELD });
    await expect(title).toHaveValue(FILLED_TITLE);
    await expect(
      body.getByRole("button", { name: "Assign owner…" })
    ).toHaveTextContent("Sam Chen");
    await userEvent.type(title, " Issue");
    await expect(title).toHaveValue(`${FILLED_TITLE} Issue`);
    await expect(body.getByRole("button", { name: CREATE })).toHaveAttribute(
      "aria-disabled",
      "false"
    );
  },
};

export const Success: Story = {
  args: {
    initialTitle: FILLED_TITLE,
    initialValues: { "artifact-type": "Issue", owner: "Ottilie Eastwick" },
    startOpen: false,
  },
  play: async ({ args, canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.click(body.getByRole("button", { name: "Add artifact" }));
    await userEvent.click(await body.findByRole("button", { name: CREATE }));
    await expect(args.onCreated).toHaveBeenCalledWith(FILLED_TITLE);
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(body.getByRole("button", { name: "Add artifact" })).toHaveFocus()
    );
  },
};

export const ReadOnly: Story = {
  args: {
    readOnly: true,
    initialValues: { owner: "Jordan Lee", repository: "closedloop-ai" },
  },
  play: async ({ canvasElement }) => {
    await expect(
      page(canvasElement).getByRole("button", { name: "Assign owner…" })
    ).toBeDisabled();
  },
};

export const CreateMore: Story = {
  args: {
    createMore: true,
    initialTitle: "First artifact",
    initialValues: {
      "artifact-type": "Issue",
      owner: "Sam Chen",
      tags: ["UX"],
    },
  },
  play: async ({ args, canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await expect(args.onCreated).toHaveBeenCalledWith("First artifact");
    await expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveValue(
      ""
    );
    await expect(
      body.getByRole("button", { name: "Assign owner…" })
    ).toHaveTextContent("Sam Chen");
    await expect(body.getByRole("switch")).toBeChecked();
  },
};

export const KeyboardCreation: Story = {
  play: async ({ args, canvasElement }) => {
    const body = page(canvasElement);
    await waitFor(() =>
      expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveFocus()
    );
    await userEvent.keyboard("Keyboard created artifact");
    body.getByRole("button", { name: TYPE_PICKER }).focus();
    await userEvent.keyboard("{Enter}");
    await body.findByRole("option", { name: DOCUMENT_OPTION });
    await userEvent.keyboard("Issue{Enter}");
    await userEvent.keyboard("{Escape}");
    await expect(body.getByRole("dialog")).toBeVisible();
    await expect(
      body.getByRole("button", { name: TYPE_PICKER })
    ).toHaveTextContent("Issue");
    body.getByRole("textbox", { name: TITLE_FIELD }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onCreated).toHaveBeenCalledWith(
      "Keyboard created artifact"
    );
  },
};

export const Expanded: Story = {
  args: {
    defaultExpanded: true,
    initialTitle: FILLED_TITLE,
    initialBody: FILLED_BODY,
  },
  play: async ({ canvasElement }) => {
    await expect(
      page(canvasElement).getByRole("button", { name: "Collapse creator" })
    ).toBeVisible();
  },
};

export const Narrow: Story = {
  args: { ...Filled.args },
  globals: { viewport: { value: CreationStoryViewport.Narrow } },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    assertRenderedCreationViewport(
      CreationStoryViewport.Narrow,
      body.getByRole("dialog")
    );
    await expect(
      body.getByRole("textbox", { name: TITLE_FIELD })
    ).toBeVisible();
    await expect(body.getByRole("button", { name: CREATE })).toBeVisible();
    await userEvent.click(
      body.getByRole("button", { name: "More creation fields" })
    );
    await expect(await body.findByText("Additional fields")).toBeVisible();
  },
};

export const Mobile: Story = {
  args: { ...Filled.args },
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
    await expect(body.getByRole("button", { name: CREATE })).toBeVisible();
    await userEvent.click(
      body.getByRole("button", { name: "More creation fields" })
    );
    await expect(await body.findByText("Additional fields")).toBeVisible();
  },
};

export const DefaultDark: Story = {
  ...Default,
  globals: { theme: "dark" },
};

export const FilledDark: Story = {
  ...Filled,
  globals: { theme: "dark" },
};
