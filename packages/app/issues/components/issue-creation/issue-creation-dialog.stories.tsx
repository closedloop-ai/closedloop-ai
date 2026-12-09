import { IssueStatus } from "@repo/api/src/types/document";
import { ISSUE_CREATE_FAILURE_MESSAGE } from "@repo/app/issues/lib/issue-create-failure";
import {
  assertRenderedCreationViewport,
  CreationStoryViewport,
} from "@repo/app/shared/components/artifact-creation/creation-story-viewport";
import { Button } from "@repo/design-system/components/ui/button";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  IssueCreationDialog,
  type IssueCreationDraft,
} from "./issue-creation-dialog";
import {
  ISSUE_PLANNING_FIELDS,
  IssueCreationOutcome,
  issueCreationRoutes,
} from "./issue-creation-story-fixtures";
import { LAST_USED_ISSUE_PROJECT_STORAGE_KEY } from "./use-last-used-issue-project";

const STATUS_BACKLOG_TRIGGER = /^Todo, Backlog$/;
const STATUS_TODO_TRIGGER = /^Todo$/;

const OWNER_TRIGGER = /^Owner: Ottilie Eastwick$/;

function IssueCreationFixture({
  fixedProject,
  initialDraft,
  onCreated,
  planningFields,
}: Readonly<{
  fixedProject: boolean;
  planningFields: boolean;
  initialDraft: IssueCreationDraft;
  onCreated: (title: string) => void;
  outcome: IssueCreationOutcome;
}>) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button onClick={() => setOpen(true)} type="button">
        Add issue
      </Button>
      <IssueCreationDialog
        extraFields={planningFields ? ISSUE_PLANNING_FIELDS : []}
        fixedProject={fixedProject}
        initialDraft={initialDraft}
        onOpenChange={setOpen}
        onSuccess={(issue) => onCreated(issue.title)}
        open={open}
      />
    </>
  );
}

const meta = {
  title: "Composites/Artifacts/Issues/Issues List/Issue Creation Dialog",
  component: IssueCreationFixture,
  tags: ["preview"],
  args: {
    fixedProject: false,
    initialDraft: {},
    onCreated: fn(),
    outcome: IssueCreationOutcome.Succeed,
    planningFields: true,
  },
  argTypes: {
    fixedProject: {
      control: "boolean",
      description: "The launch fixed the Project (a project page).",
    },
    initialDraft: {
      control: false,
      description: "Starting values: a lane's status, a duplicated issue.",
    },
    onCreated: { control: false, description: "See the Actions panel." },
    planningFields: {
      control: "boolean",
      description:
        "Dependency notes: the design shows them; the live Issues list cannot save them, so it hides them.",
    },
    outcome: {
      control: "inline-radio",
      options: ["succeed", "fail", "pending", "forbidden"],
      description: "What the Issue creation API answers.",
    },
  },
  parameters: {
    layout: "fullscreen",
    appCoreFromArgs: ({ outcome }: { outcome?: IssueCreationOutcome }) => ({
      apiRoutes: issueCreationRoutes(outcome),
    }),
  },
} satisfies Meta<typeof IssueCreationFixture>;

export default meta;
type Story = StoryObj<typeof meta>;

const TITLE_FIELD = "Issue title";
const CREATE = "Create issue";
const PROJECT = "Set project… Required";
const TEAM = "Set team…";

const FIRST_PROJECT_NAME = "Documents & Issues";
const PLATFORM_OPTION = /Platform/;
const PRODUCT_OPTION = /Product/;

function page(canvasElement: HTMLElement) {
  return within(canvasElement.ownerDocument.body);
}

async function pick(
  canvasElement: HTMLElement,
  trigger: string,
  option: RegExp
) {
  const body = page(canvasElement);
  const button = await body.findByRole("button", { name: trigger });
  await userEvent.click(button);
  await userEvent.click(await body.findByRole("option", { name: option }));
  if (button.getAttribute("aria-expanded") === "true") {
    await userEvent.keyboard("{Escape}");
  }
}

async function fillRequired(canvasElement: HTMLElement) {
  const body = page(canvasElement);
  await userEvent.type(
    await body.findByRole("textbox", { name: TITLE_FIELD }),
    "Add the board lane create"
  );
  await startsOnFirstProject(canvasElement);
}

async function startsOnFirstProject(canvasElement: HTMLElement) {
  await waitFor(() =>
    expect(
      page(canvasElement).getByRole("button", { name: PROJECT })
    ).toHaveTextContent(FIRST_PROJECT_NAME)
  );
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await waitFor(() =>
      expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveFocus()
    );
    await expect(
      body.getByRole("button", { name: STATUS_BACKLOG_TRIGGER })
    ).toHaveTextContent("Backlog");
    await expect(
      await body.findByRole("button", { name: OWNER_TRIGGER })
    ).toHaveTextContent("Ottilie Eastwick");
    await startsOnFirstProject(canvasElement);
    await expect(body.getByRole("button", { name: TEAM })).toHaveTextContent(
      "Product"
    );
    await userEvent.keyboard("Add the board lane create");
    await expect(body.getByRole("button", { name: CREATE })).toHaveAttribute(
      "aria-disabled",
      "false"
    );
  },
};

export const ErrorRetry: Story = {
  name: "Error",
  args: { outcome: IssueCreationOutcome.Fail },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await fillRequired(canvasElement);
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await expect(
      await body.findByText(ISSUE_CREATE_FAILURE_MESSAGE)
    ).toBeVisible();
    await expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveValue(
      "Add the board lane create"
    );
    await expect(body.getByRole("button", { name: "Try again" })).toBeEnabled();
  },
};

export const NoPermission: Story = {
  args: { outcome: IssueCreationOutcome.Forbidden },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await fillRequired(canvasElement);
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await expect(
      await body.findByText(ISSUE_CREATE_FAILURE_MESSAGE)
    ).toBeVisible();
  },
};

export const Submitting: Story = {
  args: { outcome: IssueCreationOutcome.Pending },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await fillRequired(canvasElement);
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await expect(
      await body.findByRole("button", { name: "Creating..." })
    ).toBeDisabled();
  },
};

export const ProjectSelectsTeam: Story = {
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    const project = await body.findByRole("button", { name: PROJECT });
    await userEvent.click(project);
    await userEvent.click(
      await body.findByRole("option", { name: PLATFORM_OPTION })
    );
    await expect(project).toHaveAttribute("aria-expanded", "false");
    await expect(body.getByRole("button", { name: TEAM })).toHaveTextContent(
      "Platform"
    );
  },
};

export const ClearTeam: Story = {
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await startsOnFirstProject(canvasElement);
    await expect(body.getByRole("button", { name: TEAM })).toHaveTextContent(
      "Product"
    );
    await pick(canvasElement, TEAM, PRODUCT_OPTION);
    await expect(body.getByRole("button", { name: TEAM })).toHaveTextContent(
      "Team"
    );
    await expect(body.getByRole("button", { name: PROJECT })).toHaveTextContent(
      "Project"
    );
  },
};

export const LaneStatus: Story = {
  args: { initialDraft: { status: IssueStatus.Todo } },
  play: async ({ canvasElement }) => {
    await expect(
      page(canvasElement).getByRole("button", { name: STATUS_TODO_TRIGGER })
    ).toHaveTextContent("Todo");
  },
};

export const Duplicate: Story = {
  args: {
    initialDraft: {
      body: "Board lanes open the composer with their status pre-filled.",
      ownerId: "user-sam",
      projectId: "project-documents-issues",
      status: IssueStatus.Todo,
      teamId: "team-product",
      title: "Add the board lane create",
    },
  },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    const title = body.getByRole("textbox", { name: TITLE_FIELD });
    await expect(title).toHaveValue("Add the board lane create");
    await expect(
      body.getByRole("button", { name: STATUS_TODO_TRIGGER })
    ).toHaveTextContent("Todo");
    await userEvent.type(title, " issue");
    await expect(title).toHaveValue("Add the board lane create issue");
    await expect(body.getByRole("button", { name: CREATE })).toHaveAttribute(
      "aria-disabled",
      "false"
    );
  },
};

export const Success: Story = {
  play: async ({ args, canvasElement }) => {
    const body = page(canvasElement);
    await fillRequired(canvasElement);
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await waitFor(() =>
      expect(args.onCreated).toHaveBeenCalledWith("Add the board lane create")
    );
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
  },
};

export const RemembersLastProject: Story = {
  beforeEach: () => {
    forgetLastUsedProject();
    return forgetLastUsedProject;
  },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await startsOnFirstProject(canvasElement);
    await pick(canvasElement, PROJECT, PLATFORM_OPTION);
    await userEvent.type(
      body.getByRole("textbox", { name: TITLE_FIELD }),
      "Add the board lane create"
    );
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
    await userEvent.click(body.getByRole("button", { name: "Add issue" }));
    await waitFor(() =>
      expect(body.getByRole("button", { name: PROJECT })).toHaveTextContent(
        "Platform"
      )
    );
  },
};

export const ReadOnly: Story = {
  args: {
    fixedProject: true,
    initialDraft: {
      projectId: "project-artifact-foundations",
      projectName: "Artifact foundations",
      teamId: "team-product",
      teamName: "Product",
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      await page(canvasElement).findByRole("button", { name: PROJECT })
    ).toBeDisabled();
  },
};

export const CreateMore: Story = {
  play: async ({ args, canvasElement }) => {
    const body = page(canvasElement);
    await fillRequired(canvasElement);
    await userEvent.click(body.getByRole("switch"));
    await userEvent.click(body.getByRole("button", { name: CREATE }));
    await waitFor(() =>
      expect(body.getByRole("textbox", { name: TITLE_FIELD })).toHaveValue("")
    );
    await expect(args.onCreated).not.toHaveBeenCalled();
    await expect(body.getByRole("button", { name: PROJECT })).toHaveTextContent(
      "Documents & Issues"
    );
  },
};

export const MoreFields: Story = {
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await startsOnFirstProject(canvasElement);
    await userEvent.click(
      body.getByRole("button", { name: "More creation fields" })
    );
    await expect(
      await body.findByRole("button", { name: "Set repository…" })
    ).toBeVisible();
    await expect(
      body.getByRole("button", { name: "Link artifacts…" })
    ).toBeVisible();
    await expect(
      body.getByRole("textbox", { name: "Dependency notes" })
    ).toBeVisible();
  },
};

export const MoreFieldsLive: Story = {
  args: { planningFields: false },
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.click(
      body.getByRole("button", { name: "More creation fields" })
    );
    await expect(
      await body.findByRole("button", { name: "Link artifacts…" })
    ).toBeVisible();
  },
};

export const UnsavedClose: Story = {
  play: async ({ canvasElement }) => {
    const body = page(canvasElement);
    await userEvent.type(
      await body.findByRole("textbox", { name: TITLE_FIELD }),
      "Add the board lane create"
    );
    await userEvent.click(body.getByRole("button", { name: "Close creator" }));
    await expect(
      await body.findByRole("dialog", { name: "Discard this issue?" })
    ).toBeVisible();
    await expect(
      body.getByText("What you entered will be lost.")
    ).toBeVisible();
    await expect(
      body.getByRole("button", { name: "Keep editing" })
    ).toBeVisible();
    await expect(body.getByRole("button", { name: "Discard" })).toBeVisible();
  },
};

export const Mobile: Story = {
  args: { initialDraft: Duplicate.args?.initialDraft ?? {} },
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
    await expect(
      await body.findByRole("button", { name: "Set repository…" })
    ).toBeVisible();
  },
};

export const DefaultDark: Story = {
  ...Default,
  globals: { theme: "dark" },
};

export const DuplicateDark: Story = {
  ...Duplicate,
  globals: { theme: "dark" },
};

function forgetLastUsedProject() {
  for (const key of Object.keys(globalThis.localStorage)) {
    if (key.startsWith(LAST_USED_ISSUE_PROJECT_STORAGE_KEY)) {
      globalThis.localStorage.removeItem(key);
    }
  }
}
