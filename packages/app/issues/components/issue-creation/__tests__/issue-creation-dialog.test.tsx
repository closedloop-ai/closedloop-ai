import { LinkType } from "@repo/api/src/types/artifact";
import {
  DocumentType,
  ISSUE_STATUS_OPTIONS,
  IssueStatus,
} from "@repo/api/src/types/document";
import { getDocumentRoute } from "@repo/app/documents/lib/document-navigation";
import { ISSUE_CREATE_FAILURE_MESSAGE } from "@repo/app/issues/lib/issue-create-failure";
import { CreationFieldPlacement } from "@repo/app/shared/components/artifact-creation/artifact-creation-schema";
import { CREATION_FIELD_EMPTY_LABEL } from "@repo/app/shared/components/artifact-creation/creation-field-pill";
import { PRIORITY_OPTIONS_HIGHEST_FIRST } from "@repo/app/shared/lib/priority-constants";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { Toaster, toast } from "@repo/design-system/components/ui/sonner";
import { USER_SELECT_LOADING_LABEL } from "@repo/design-system/components/ui/user-select-popover";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/vocabulary/priority-order";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { onlineManager } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IssueCreationDialog,
  type IssueCreationDialogProps,
} from "../issue-creation-dialog";
import {
  IssueCreationFieldId,
  issueCreationFields,
} from "../issue-creation-fields";
import {
  ISSUE_CREATION_CREATED,
  ISSUE_CREATION_CREATOR,
  ISSUE_PLANNING_FIELDS,
  IssueCreationOutcome,
  issueCreationRoutes,
} from "../issue-creation-story-fixtures";

const STATUS_BACKLOG_TRIGGER = /^Todo, Backlog$/;

vi.mock("@repo/rich-text", async () => ({
  RichTextEditor: (
    await import("@repo/app/shared/test-fixtures/rich-text-editor-stub")
  ).RichTextEditorStub,
}));

const FLOW = { timeout: 30_000 };

const OWNER_TRIGGER = /^Owner: Ottilie Eastwick$/;
const PRIORITY_TRIGGER = /^No priority$/;
const TITLE = "Issue title";
const CREATE = "Create issue";
const PROJECT = "Set project… Required";
const CREATE_HELD = ["aria-disabled", "true"] as const;
const CREATE_OPEN = ["aria-disabled", "false"] as const;

const FIRST_PROJECT = "Documents & Issues";
const FOUNDATIONS_OPTION = /Artifact foundations/;

const LAST_USED_KEY = "issues:last-used-project::id:user_test:org_test";
const PRD_OPTION = /Documents list/;
const SAM_OPTION = /Sam Chen/;
const CREATOR_OPTION = /Ottilie Eastwick/;
const HIGH_OPTION = /High/;
const REPO_OPTION = /closedloop-ai/;
const PLATFORM_OPTION = /Platform/;

type Captured = {
  creates: unknown[];
  links: unknown[];

  linkableReads: string[];
};

type ProjectsRoute = Pick<FixtureRoute, "respond" | "status">;

const UNUSABLE_PROJECTS_READS: readonly (readonly [string, ProjectsRoute])[] = [
  ["the organization has no project", { respond: () => [] }],
  ["the projects read fails", { respond: () => null, status: 500 }],
];

function Host(props: Partial<IssueCreationDialogProps>) {
  const [open, setOpen] = useState(true);
  return <IssueCreationDialog onOpenChange={setOpen} open={open} {...props} />;
}

function renderDialog(
  outcome: IssueCreationOutcome,
  props: Partial<IssueCreationDialogProps> = {},
  projectsRoute?: ProjectsRoute,
  linkableRoute?: Pick<FixtureRoute, "respond">
) {
  const captured: Captured = { creates: [], links: [], linkableReads: [] };
  const routes = issueCreationRoutes(outcome).map((route): FixtureRoute => {
    if (projectsRoute && route.method === "GET" && route.path === "/projects") {
      return { ...route, ...projectsRoute };
    }
    if (route.method === "GET" && route.path === "/documents") {
      return {
        ...route,
        respond: (context) => {
          captured.linkableReads.push(context.searchParams.toString());
          return (linkableRoute ?? route).respond(context);
        },
      };
    }
    if (route.method === "POST" && route.path === "/documents") {
      return {
        ...route,
        respond: (context) => {
          captured.creates.push(context.body);
          return route.respond(context);
        },
      };
    }
    if (route.method === "POST" && route.path === "/artifact-links") {
      return {
        ...route,
        respond: (context) => {
          captured.links.push(context.body);
          return route.respond(context);
        },
      };
    }
    return route;
  });
  const navigation = createMemoryNavigation({ orgSlug: "org-test" });
  const { unmount } = render(
    <>
      <Toaster />
      <AppCoreStoryProviders
        apiRoutes={routes}
        navigationAdapter={navigation.adapter}
      >
        <Host {...props} />
      </AppCoreStoryProviders>
    </>
  );
  return { captured, navigation, unmount, user: userEvent.setup() };
}

async function startsOn(projectName: string) {
  await waitFor(() =>
    expect(screen.getByRole("button", { name: PROJECT })).toHaveTextContent(
      projectName
    )
  );
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  toast.dismiss();
});

async function pick(
  user: ReturnType<typeof userEvent.setup>,
  trigger: string,
  option: RegExp
) {
  const button = await screen.findByRole("button", { name: trigger });
  await user.click(button);
  await user.click(await screen.findByRole("option", { name: option }));
  if (button.getAttribute("aria-expanded") === "true") {
    await user.keyboard("{Escape}");
  }
}

async function pickFromEditor(
  user: ReturnType<typeof userEvent.setup>,
  trigger: RegExp,
  role: "menuitem" | "option",
  option: RegExp
) {
  await user.click(await screen.findByRole("button", { name: trigger }));
  await user.click(await screen.findByRole(role, { name: option }));
}

describe("IssueCreationDialog", FLOW, () => {
  it("AC-21 defaults to Backlog, the creator as Owner, no Priority and the first project of the list when none is remembered", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Succeed);
    expect(
      screen.getByRole("button", { name: STATUS_BACKLOG_TRIGGER })
    ).toHaveTextContent("Backlog");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: OWNER_TRIGGER })
      ).toHaveTextContent("Ottilie Eastwick")
    );

    expect(
      screen.getByRole("button", { name: PRIORITY_TRIGGER })
    ).toHaveTextContent(PRIORITY_LABEL_NONE);
    await startsOn(FIRST_PROJECT);
    expect(screen.getByRole("button", { name: "Set team…" })).toHaveTextContent(
      "Product"
    );
    const create = screen.getByRole("button", { name: CREATE });
    expect(create).toHaveAttribute(...CREATE_HELD);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    expect(create).toHaveAttribute(...CREATE_OPEN);
  });

  it("closes the Project picker as soon as a project is selected", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Succeed);
    const project = screen.getByRole("button", { name: PROJECT });
    await startsOn(FIRST_PROJECT);
    await user.click(project);
    await user.click(
      await screen.findByRole("option", { name: FOUNDATIONS_OPTION })
    );

    expect(project).toHaveTextContent("Artifact foundations");
    expect(project).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("option", { name: FOUNDATIONS_OPTION })
    ).toBeNull();
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("creates with every entered value, links artifacts, and stays on the list with a link to the issue", async () => {
    const { captured, navigation, user } = renderDialog(
      IssueCreationOutcome.Succeed
    );
    const before = navigation.getCurrentHref();
    await user.type(screen.getByRole("textbox", { name: TITLE }), " Lane add ");
    await user.type(
      screen.getByRole("textbox", { name: "Issue description" }),
      "Board lanes create."
    );
    await pick(user, PROJECT, FOUNDATIONS_OPTION);
    await pickFromEditor(user, OWNER_TRIGGER, "option", SAM_OPTION);
    await pickFromEditor(user, PRIORITY_TRIGGER, "menuitem", HIGH_OPTION);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    await pick(user, "Set repository…", REPO_OPTION);
    await user.click(
      await screen.findByRole("button", { name: "Link artifacts…" })
    );
    await user.click(await screen.findByRole("option", { name: PRD_OPTION }));
    await user.keyboard("{Escape}");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: CREATE }));

    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toEqual({
      assigneeId: "user-sam",
      content: "Board lanes create.",
      priority: "HIGH",
      projectId: "project-artifact-foundations",
      repositorySelection: {
        primary: { fullName: "closedloop-ai/closedloop-ai" },
      },
      status: IssueStatus.Backlog,
      title: "Lane add",
      type: DocumentType.Feature,
    });
    await waitFor(() =>
      expect(captured.links).toEqual([
        {
          linkType: LinkType.Produces,
          sourceId: "doc-prd-798",
          targetId: ISSUE_CREATION_CREATED.id,
        },
      ])
    );
    const route = getDocumentRoute(ISSUE_CREATION_CREATED);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(navigation.getCurrentHref()).toBe(before);
    const createdLink = await screen.findByRole("link", {
      name: `${ISSUE_CREATION_CREATED.slug} created`,
    });
    expect(createdLink).toHaveAttribute("href", `/org-test${route}`);
    await user.click(createdLink);
    expect(navigation.getCurrentHref()).toBe(`/org-test${route}`);
  });

  it("hands the created issue to onSuccess instead of navigating", async () => {
    const onSuccess = vi.fn();
    const { navigation, user } = renderDialog(IssueCreationOutcome.Succeed, {
      initialDraft: { projectId: "project-platform", teamId: "team-platform" },
      onSuccess,
    });
    const before = navigation.getCurrentHref();
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() =>
      expect(onSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ id: ISSUE_CREATION_CREATED.id })
      )
    );
    expect(navigation.getCurrentHref()).toBe(before);
  });

  it("sends the creator as the assignee and no priority when neither is changed", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed, {
      initialDraft: { projectId: "project-platform", teamId: "team-platform" },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: OWNER_TRIGGER })
      ).toHaveTextContent("Ottilie Eastwick")
    );
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toMatchObject({
      assigneeId: ISSUE_CREATION_CREATOR.id,
    });
    expect(captured.creates[0]).not.toHaveProperty("priority");
  });

  it("links a projectless parent after choosing the new issue's required project", async () => {
    const parentIssue = { id: "doc-unassigned", title: "Unassigned issue" };
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed, {
      initialDraft: { projectId: null },
      parentIssue,
    });
    await pick(user, PROJECT, FOUNDATIONS_OPTION);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Sub-issue");
    await user.click(screen.getByRole("button", { name: CREATE }));

    await waitFor(() =>
      expect(captured.links).toEqual([
        {
          linkType: LinkType.Produces,
          sourceId: parentIssue.id,
          targetId: ISSUE_CREATION_CREATED.id,
        },
      ])
    );
    expect(captured.creates).toEqual([
      expect.objectContaining({ projectId: "project-artifact-foundations" }),
    ]);
  });

  it("keeps a repository picked under another Team visible and clearable", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await startsOn(FIRST_PROJECT);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    await pick(user, "Set repository…", REPO_OPTION);
    await user.keyboard("{Escape}");
    await pick(user, "Set team…", PLATFORM_OPTION);
    await pick(user, PROJECT, PLATFORM_OPTION);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    const repository = await screen.findByRole("button", {
      name: "Set repository…",
    });
    expect(repository).toHaveTextContent("closedloop-ai/closedloop-ai");
    await pick(user, "Set repository…", REPO_OPTION);
    expect(
      screen.getByRole("button", { name: "Set repository…" })
    ).not.toHaveTextContent("closedloop-ai/closedloop-ai");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toMatchObject({
      projectId: "project-platform",
    });
    expect(captured.creates[0]).not.toHaveProperty("repositorySelection");
  });

  it("picks Status and Priority by number, while a digit in Project goes to its search", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await startsOn(FIRST_PROJECT);
    await user.click(screen.getByRole("button", { name: PROJECT }));
    await user.keyboard("2");
    expect(screen.getByRole("combobox")).toHaveValue("2");

    expect(screen.getByRole("button", { name: PROJECT })).toHaveTextContent(
      FIRST_PROJECT
    );
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: PRIORITY_TRIGGER }));
    await user.keyboard("2");

    await user.click(
      screen.getByRole("button", { name: STATUS_BACKLOG_TRIGGER })
    );
    await user.keyboard("1");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toMatchObject({
      priority: PRIORITY_OPTIONS_HIGHEST_FIRST[1],
      status: ISSUE_STATUS_OPTIONS[2],
    });
  });

  it("starts from a lane's status and sends it", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed, {
      initialDraft: {
        projectId: "project-platform",
        status: IssueStatus.Todo,
        teamId: "team-platform",
      },
    });
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() =>
      expect(captured.creates[0]).toMatchObject({ status: IssueStatus.Todo })
    );
  });

  it("with Create more, stays open, clears the title and keeps the scope", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "First");
    await startsOn(FIRST_PROJECT);
    await user.click(screen.getByRole("switch"));
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue("")
    );
    expect(screen.getByRole("button", { name: PROJECT })).toHaveTextContent(
      FIRST_PROJECT
    );
  });

  it("after Create more success, Escape closes without a prompt", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed);
    await startsOn(FIRST_PROJECT);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "First");
    await user.click(screen.getByRole("switch"));
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue("")
    );
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Create issue" })).toBeNull()
    );
    expect(
      screen.queryByRole("dialog", { name: "Discard this issue?" })
    ).toBeNull();
  });

  it("keeps everything entered and offers Try again when the API fails", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Fail, {
      initialDraft: { projectId: "project-platform", teamId: "team-platform" },
    });
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await user.click(screen.getByRole("button", { name: CREATE }));
    expect(
      await screen.findByText(ISSUE_CREATE_FAILURE_MESSAGE)
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue(
      "Lane add"
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("leaves dependency notes out of the live overflow", async () => {
    const fields = issueCreationFields({
      choices: {
        teams: [],
        projects: [],
        repositories: [],
        linkableArtifacts: [],
      },
      fixedProject: false,
      projectChoicesTeamId: null,
      repository: null,
      teamId: null,
    });
    expect(fields.header.map((field) => field.id)).toEqual([
      IssueCreationFieldId.Team,
      IssueCreationFieldId.Project,
    ]);
    expect(fields.overflow.map((field) => field.id)).toEqual([
      IssueCreationFieldId.Repository,
      IssueCreationFieldId.LinkedArtifacts,
    ]);
    const { user } = renderDialog(IssueCreationOutcome.Succeed);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    expect(
      await screen.findByRole("button", { name: "Link artifacts…" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Dependency notes" })
    ).toBeNull();
  });

  it("shows the dependency notes a host adds to the schema", async () => {
    expect(ISSUE_PLANNING_FIELDS.map((field) => field.id)).toEqual([
      IssueCreationFieldId.DependencyNotes,
    ]);
    const { user } = renderDialog(IssueCreationOutcome.Succeed, {
      extraFields: ISSUE_PLANNING_FIELDS,
    });
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    expect(
      screen.getByRole("textbox", { name: "Dependency notes" })
    ).toBeInTheDocument();
  });

  it("asks before discarding a typed issue", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Succeed);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Draft");
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    expect(
      await screen.findByRole("dialog", { name: "Discard this issue?" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: TITLE })).toBeNull()
    );
  });

  it("AC-2 asks before discarding a field-only edit and Keep editing retains it", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Succeed);
    await pickFromEditor(user, PRIORITY_TRIGGER, "menuitem", HIGH_OPTION);
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    expect(
      await screen.findByRole("dialog", { name: "Discard this issue?" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(
      screen.getByRole("button", { name: HIGH_OPTION })
    ).toBeInTheDocument();
  });

  it("AC-1 re-picking the creator leaves the draft clean", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Succeed);
    await pickFromEditor(user, OWNER_TRIGGER, "option", CREATOR_OPTION);
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Create issue" })).toBeNull()
    );
    expect(
      screen.queryByRole("dialog", { name: "Discard this issue?" })
    ).toBeNull();
  });

  it("AC-2 treats a numeric extra field set to zero as an edit", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Succeed, {
      extraFields: [
        {
          id: "estimate",
          kind: "number",
          label: "Estimate",
          placement: CreationFieldPlacement.Overflow,
        },
      ],
    });
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    await user.type(screen.getByRole("spinbutton", { name: "Estimate" }), "0");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    expect(
      await screen.findByRole("dialog", { name: "Discard this issue?" })
    ).toBeInTheDocument();
  });

  it("shows a launch-fixed scope read-only", async () => {
    renderDialog(IssueCreationOutcome.Succeed, {
      fixedProject: true,
      initialDraft: { projectId: "project-platform", teamId: "team-platform" },
    });
    expect(await screen.findByRole("button", { name: PROJECT })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Set team…" })).toBeDisabled();
  });
});

describe("IssueCreationDialog last-used project (ISS-14372)", FLOW, () => {
  async function createIn(
    outcome: IssueCreationOutcome,
    project: RegExp
  ): Promise<ReturnType<typeof renderDialog>> {
    const rendered = renderDialog(outcome, { onSuccess: vi.fn() });
    await startsOn(FIRST_PROJECT);
    await pick(rendered.user, PROJECT, project);
    await rendered.user.type(
      screen.getByRole("textbox", { name: TITLE }),
      "Lane add"
    );
    await rendered.user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(rendered.captured.creates).toHaveLength(1));
    return rendered;
  }

  it("AC-21 starts the next composer on the project of the last created issue, after a remount, and it can still be changed", async () => {
    const first = await createIn(IssueCreationOutcome.Succeed, PLATFORM_OPTION);
    await waitFor(() =>
      expect(localStorage.getItem(LAST_USED_KEY)).toBe('"project-platform"')
    );
    first.unmount();

    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed);
    await startsOn("Platform");
    expect(screen.getByRole("button", { name: "Set team…" })).toHaveTextContent(
      "Platform"
    );

    await pick(user, PROJECT, FOUNDATIONS_OPTION);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Second");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toMatchObject({
      projectId: "project-artifact-foundations",
    });
  });

  it("AC-24 remembers nothing when the create is rejected", async () => {
    const failed = await createIn(IssueCreationOutcome.Fail, PLATFORM_OPTION);
    expect(
      await screen.findByText(ISSUE_CREATE_FAILURE_MESSAGE)
    ).toBeInTheDocument();
    expect(localStorage.getItem(LAST_USED_KEY)).toBeNull();
    failed.unmount();

    renderDialog(IssueCreationOutcome.Succeed);
    await startsOn(FIRST_PROJECT);
  });

  it.each([
    ["a project the viewer can no longer see", '"project-archived"'],
    ["a stored value that is not a project id", '{"projectId":7}'],
    ["an empty stored id", '""'],
    ["stored bytes that are not JSON", "project-platform"],
  ])(
    "AC-23 falls back to the first project for %s, and submits that one",
    async (_label, stored) => {
      localStorage.setItem(LAST_USED_KEY, stored);
      const { captured, user } = renderDialog(IssueCreationOutcome.Succeed, {
        onSuccess: vi.fn(),
      });

      await startsOn(FIRST_PROJECT);
      await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
      await user.click(screen.getByRole("button", { name: CREATE }));

      await waitFor(() => expect(captured.creates).toHaveLength(1));
      expect(captured.creates[0]).toMatchObject({
        projectId: "project-documents-issues",
      });
    }
  );

  it("AC-33 sends no project-documents read at open, one when the pointer enters the Linked artifacts pill, and none more when it opens", async () => {
    localStorage.setItem(LAST_USED_KEY, '"project-platform"');
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed);

    await startsOn("Platform");
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    const linkPicker = await screen.findByRole("button", {
      name: "Link artifacts…",
    });
    expect(captured.linkableReads).toEqual([]);

    await user.hover(linkPicker);
    await waitFor(() =>
      expect(captured.linkableReads).toEqual(["projectId=project-platform"])
    );
    expect(screen.queryByRole("option", { name: PRD_OPTION })).toBeNull();

    await user.click(linkPicker);
    expect(
      await screen.findByRole("option", { name: PRD_OPTION })
    ).toBeVisible();
    expect(captured.linkableReads).toEqual(["projectId=project-platform"]);
  });

  it("AC-33 focusing the Linked artifacts pill alone sends the one project-documents read", async () => {
    localStorage.setItem(LAST_USED_KEY, '"project-platform"');
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed);

    await startsOn("Platform");
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    const linkPicker = await screen.findByRole("button", {
      name: "Link artifacts…",
    });

    expect(linkPicker).not.toHaveFocus();
    expect(captured.linkableReads).toEqual([]);

    act(() => linkPicker.focus());
    expect(linkPicker).toHaveFocus();
    await waitFor(() =>
      expect(captured.linkableReads).toEqual(["projectId=project-platform"])
    );
    expect(screen.queryByRole("option", { name: PRD_OPTION })).toBeNull();
  });

  it("AC-34 the Linked artifacts menu says it is loading while its read is in flight, not that there are no options", async () => {
    let release: (documents: unknown[]) => void = () => undefined;
    const held = new Promise<unknown[]>((resolve) => {
      release = resolve;
    });
    const { captured, user } = renderDialog(
      IssueCreationOutcome.Succeed,
      {},
      undefined,
      { respond: () => held }
    );
    await startsOn(FIRST_PROJECT);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    await user.click(
      await screen.findByRole("button", { name: "Link artifacts…" })
    );
    const menu = within(await screen.findByRole("listbox"));
    expect(await menu.findByText(USER_SELECT_LOADING_LABEL)).toBeVisible();
    expect(captured.linkableReads).toHaveLength(1);
    expect(menu.queryByText(CREATION_FIELD_EMPTY_LABEL)).toBeNull();

    await act(async () => {
      release([]);
      await held;
    });
    expect(await menu.findByText(CREATION_FIELD_EMPTY_LABEL)).toBeVisible();
    expect(menu.queryByText(USER_SELECT_LOADING_LABEL)).toBeNull();
  });

  it("AC-34 the Linked artifacts menu says there are no options once its read has answered with none", async () => {
    const { captured, user } = renderDialog(
      IssueCreationOutcome.Succeed,
      {},
      undefined,
      { respond: () => [] }
    );
    await startsOn(FIRST_PROJECT);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    await user.click(
      await screen.findByRole("button", { name: "Link artifacts…" })
    );
    const menu = within(await screen.findByRole("listbox"));
    expect(await menu.findByText(CREATION_FIELD_EMPTY_LABEL)).toBeVisible();
    expect(captured.linkableReads).toHaveLength(1);
    expect(menu.queryByText(USER_SELECT_LOADING_LABEL)).toBeNull();
  });

  it("AC-34 the Linked artifacts menu says it is loading while its first read waits offline", async () => {
    const { captured, user } = renderDialog(
      IssueCreationOutcome.Succeed,
      {},
      undefined,
      { respond: () => [] }
    );
    await startsOn(FIRST_PROJECT);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    const linkPicker = await screen.findByRole("button", {
      name: "Link artifacts…",
    });
    try {
      act(() => onlineManager.setOnline(false));
      await user.click(linkPicker);
      const menu = within(await screen.findByRole("listbox"));

      expect(await menu.findByText(USER_SELECT_LOADING_LABEL)).toBeVisible();
      expect(captured.linkableReads).toEqual([]);
      expect(menu.queryByText(CREATION_FIELD_EMPTY_LABEL)).toBeNull();
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });

  it("AC-22 a launch that fixes the project ignores the remembered one", async () => {
    localStorage.setItem(LAST_USED_KEY, '"project-platform"');
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed, {
      fixedProject: true,
      initialDraft: {
        projectId: "project-artifact-foundations",
        teamId: "team-product",
      },
      onSuccess: vi.fn(),
    });

    await startsOn("Artifact foundations");
    expect(screen.getByRole("button", { name: PROJECT })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toMatchObject({
      projectId: "project-artifact-foundations",
    });
  });

  it("AC-22 a fixed launch names its own project and team when the organization's lists do not hold them, and submits that project", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed, {
      fixedProject: true,
      initialDraft: {
        projectId: "project-archived",
        projectName: "Archived roadmap",
        teamId: "team-archive",
        teamName: "Archive crew",
      },
      onSuccess: vi.fn(),
    });

    await startsOn("Archived roadmap");
    expect(screen.getByRole("button", { name: PROJECT })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Set team…" })).toHaveTextContent(
      "Archive crew"
    );
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toMatchObject({
      projectId: "project-archived",
    });
  });

  it("AC-21 keeps the project and its linked artifacts where they started when the remembered project changes under an open, untouched draft", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed, {
      onSuccess: vi.fn(),
    });
    await startsOn(FIRST_PROJECT);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    await user.click(
      await screen.findByRole("button", { name: "Link artifacts…" })
    );
    await user.click(await screen.findByRole("option", { name: PRD_OPTION }));
    await user.keyboard("{Escape}");
    await user.keyboard("{Escape}");

    act(() => {
      localStorage.setItem(LAST_USED_KEY, '"project-platform"');
      globalThis.dispatchEvent(
        new StorageEvent("storage", {
          key: LAST_USED_KEY,
          newValue: '"project-platform"',
        })
      );
    });

    expect(screen.getByRole("button", { name: PROJECT })).toHaveTextContent(
      FIRST_PROJECT
    );
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toMatchObject({
      projectId: "project-documents-issues",
    });
    await waitFor(() =>
      expect(captured.links).toEqual([
        {
          linkType: LinkType.Produces,
          sourceId: "doc-prd-798",
          targetId: ISSUE_CREATION_CREATED.id,
        },
      ])
    );
  });

  it("AC-21 drops linked artifacts when the project they were picked under is changed", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed, {
      onSuccess: vi.fn(),
    });
    await startsOn(FIRST_PROJECT);
    await user.click(
      screen.getByRole("button", { name: "More creation fields" })
    );
    await user.click(
      await screen.findByRole("button", { name: "Link artifacts…" })
    );
    await user.click(await screen.findByRole("option", { name: PRD_OPTION }));
    await user.keyboard("{Escape}");
    await user.keyboard("{Escape}");
    await pick(user, PROJECT, PLATFORM_OPTION);

    await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    expect(captured.creates[0]).toMatchObject({
      projectId: "project-platform",
    });
    expect(captured.links).toEqual([]);
  });

  it.each(UNUSABLE_PROJECTS_READS)(
    "AC-23 IL-7 selects nothing and keeps Create held when %s, whatever is remembered, and a click on it marks Project and creates nothing",
    async (_label, projectsRoute) => {
      localStorage.setItem(LAST_USED_KEY, '"project-platform"');
      const { captured, user } = renderDialog(
        IssueCreationOutcome.Succeed,
        {},
        projectsRoute
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: OWNER_TRIGGER })
        ).toHaveTextContent("Ottilie Eastwick")
      );

      await user.type(screen.getByRole("textbox", { name: TITLE }), "Lane add");

      expect(screen.getByRole("button", { name: PROJECT })).toHaveTextContent(
        "Project"
      );
      const create = screen.getByRole("button", { name: CREATE });
      expect(create).toHaveAttribute(...CREATE_HELD);
      expect(captured.creates).toEqual([]);
      await user.click(create);
      expect(screen.getByRole("button", { name: PROJECT })).toHaveClass(
        "text-destructive"
      );
      expect(captured.creates).toEqual([]);
    }
  );

  it("AC-21 after Create more in a project the user changed to, closes without a prompt", async () => {
    const { captured, user } = renderDialog(IssueCreationOutcome.Succeed);
    await startsOn(FIRST_PROJECT);
    await pick(user, PROJECT, PLATFORM_OPTION);
    await user.type(screen.getByRole("textbox", { name: TITLE }), "First");
    await user.click(screen.getByRole("switch"));
    await user.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => expect(captured.creates).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue("")
    );
    expect(screen.getByRole("button", { name: PROJECT })).toHaveTextContent(
      "Platform"
    );

    await user.click(screen.getByRole("button", { name: "Close creator" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Create issue" })).toBeNull()
    );
    expect(
      screen.queryByRole("dialog", { name: "Discard this issue?" })
    ).toBeNull();
  });

  it("AC-21 closes without a prompt when only the starting project was filled in", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Succeed);
    await startsOn(FIRST_PROJECT);

    await user.click(screen.getByRole("button", { name: "Close creator" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Create issue" })).toBeNull()
    );
    expect(
      screen.queryByRole("dialog", { name: "Discard this issue?" })
    ).toBeNull();
  });

  it("AC-21 asks before discarding a project the user changed", async () => {
    const { user } = renderDialog(IssueCreationOutcome.Succeed);
    await startsOn(FIRST_PROJECT);
    await pick(user, PROJECT, PLATFORM_OPTION);

    await user.click(screen.getByRole("button", { name: "Close creator" }));

    expect(
      await screen.findByRole("dialog", { name: "Discard this issue?" })
    ).toBeInTheDocument();
  });
});
