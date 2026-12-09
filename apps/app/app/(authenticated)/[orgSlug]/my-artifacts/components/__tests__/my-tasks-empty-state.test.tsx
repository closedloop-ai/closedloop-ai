import type { CreateDocumentModalProps } from "@repo/app/projects/components/detail/create-document-modal";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useParams: vi.fn(() => ({ orgSlug: "test-org" })),
  usePathname: vi.fn(() => "/test-org/my-artifacts"),
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn() })),
}));

vi.mock(
  "@/app/(authenticated)/[orgSlug]/teams/[teamId]/projects/[projectId]/components/create-document-modal",
  () => ({
    CreateDocumentModal: ({ projectId, teamId }: CreateDocumentModalProps) => (
      <div
        data-project-id={projectId}
        data-team-id={teamId}
        data-testid="create-document-modal"
      />
    ),
  })
);

vi.mock(
  "@repo/app/issues/components/issue-creation/issue-creation-dialog",
  () => ({
    IssueCreationDialog: (props: {
      open: boolean;
      fixedProject?: boolean;
      initialDraft?: { projectId?: string | null };
    }) =>
      props.open ? (
        <div
          data-fixed-project={String(props.fixedProject === true)}
          data-launch-project={props.initialDraft?.projectId ?? ""}
          data-testid="issue-composer"
        />
      ) : null,
  })
);

vi.mock("@/app/(authenticated)/[orgSlug]/teams/components/team-modal", () => ({
  TeamModal: ({ trigger }: { trigger: ReactNode }) => (
    <div data-testid="team-modal">{trigger}</div>
  ),
}));

import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { MyTasksEmptyState } from "../my-tasks-empty-state";

const RAW_PALETTE_CLASS =
  /\b(?:bg|text|border)-(?:blue|amber|red|green|purple|pink|indigo|orange|teal|cyan)-\d{2,3}\b/;

const OPEN_AN_ISSUE_COPY = /open an issue/i;
const DESCRIBE_WHAT_YOU_WANT_BUILT_COPY = /describe what you want built/i;

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("ISS-14436 My Tasks PRD project", () => {
  it.each([
    { remembered: "project-2", expected: "project-2", team: "team-2" },
    { remembered: "deleted-project", expected: "project-1", team: "team-1" },
    { remembered: null, expected: "project-1", team: "team-1" },
  ])(
    "uses the last-used project and its own team ($remembered)",
    ({ remembered, expected, team }) => {
      if (remembered) {
        localStorage.setItem(
          "issues:last-used-project::id:user-1:org-a",
          JSON.stringify(remembered)
        );
      }
      const first = makeProject({ id: "project-1" });
      const second = makeProject({
        id: "project-2",
        teams: first.teams.map((entry) => ({ ...entry, id: "team-2" })),
      });
      render(
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            orgId: "org-a",
            userId: "user-1",
          })}
        >
          <MyTasksEmptyState projects={[first, second]} />
        </AuthAdapterProvider>
      );
      fireEvent.click(screen.getByRole("button", { name: "Create PRD" }));
      expect(screen.getByTestId("create-document-modal")).toHaveAttribute(
        "data-project-id",
        expected
      );
      expect(screen.getByTestId("create-document-modal")).toHaveAttribute(
        "data-team-id",
        team
      );
    }
  );
});

describe("ISS-14436 My Tasks PRD project without a team", () => {
  // ISS-14839: a remembered project with no team cannot carry its own team, so
  // the PRD action keeps the first project's context (#10194 "its own team").
  it("falls back to the first project when the remembered one has no team", () => {
    localStorage.setItem(
      "issues:last-used-project::id:user-1:org-a",
      JSON.stringify("teamless-project")
    );
    const first = makeProject({ id: "project-1" });
    const teamless = makeProject({ id: "teamless-project", teams: [] });
    render(
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({ orgId: "org-a", userId: "user-1" })}
      >
        <MyTasksEmptyState projects={[first, teamless]} />
      </AuthAdapterProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Create PRD" }));
    const modal = screen.getByTestId("create-document-modal");
    expect(modal).toHaveAttribute("data-project-id", "project-1");
    expect(modal).toHaveAttribute("data-team-id", "team-1");
  });
});

describe("ISS-14436 My Tasks PRD project while the dialog is open", () => {
  it("keeps the project the dialog opened on when another tab changes the last-used project (whitlockk)", () => {
    const storageKey = "issues:last-used-project::id:user-1:org-a";
    const first = makeProject({ id: "project-1" });
    const second = makeProject({
      id: "project-2",
      teams: first.teams.map((entry) => ({ ...entry, id: "team-2" })),
    });
    render(
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({ orgId: "org-a", userId: "user-1" })}
      >
        <MyTasksEmptyState projects={[first, second]} />
      </AuthAdapterProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Create PRD" }));
    const newValue = JSON.stringify("project-2");
    act(() => {
      localStorage.setItem(storageKey, newValue);
      window.dispatchEvent(
        new StorageEvent("storage", { key: storageKey, newValue })
      );
    });
    const modal = screen.getByTestId("create-document-modal");
    expect(modal).toHaveAttribute("data-project-id", "project-1");
    expect(modal).toHaveAttribute("data-team-id", "team-1");
  });
});

describe("MyTasksEmptyState — no project context", () => {
  it("renders a 'Create a Team' action that opens the team modal", () => {
    render(<MyTasksEmptyState projects={[]} />);

    expect(screen.getByTestId("team-modal")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create a Team" })
    ).toBeInTheDocument();
  });

  it("does not link to the non-existent /teams route", () => {
    const { container } = render(<MyTasksEmptyState projects={[]} />);

    expect(
      container.querySelector('a[href$="/teams"]')
    ).not.toBeInTheDocument();
  });

  it("does not render the team-creation action when project context exists", () => {
    render(<MyTasksEmptyState projects={[makeProject()]} />);

    expect(screen.queryByTestId("team-modal")).not.toBeInTheDocument();
  });

  it("renders both create paths as buttons in the empty-state action slot", () => {
    const { container } = render(
      <MyTasksEmptyState projects={[makeProject()]} />
    );

    expect(
      screen.getByRole("button", { name: "Create PRD" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create Issue" })
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="empty-content"]')
    ).toContainElement(screen.getByRole("button", { name: "Create Issue" }));
  });

  it("AC-20 Create Issue opens the issue composer, with the project left to the composer's own default", () => {
    render(<MyTasksEmptyState projects={[makeProject()]} />);
    expect(screen.queryByTestId("issue-composer")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create Issue" }));

    const composer = screen.getByTestId("issue-composer");
    expect(composer).toHaveAttribute("data-fixed-project", "false");
    expect(composer).toHaveAttribute("data-launch-project", "");
  });

  it("AC-20 offers no issue composer without project context", () => {
    render(<MyTasksEmptyState projects={[]} />);

    expect(
      screen.queryByRole("button", { name: "Create Issue" })
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("issue-composer")).not.toBeInTheDocument();
  });

  it("does not promise create paths the no-team branch has no button for", () => {
    render(<MyTasksEmptyState projects={[]} />);

    expect(
      screen.getByText("Create a team to start assigning work.")
    ).toBeInTheDocument();
    expect(screen.queryByText(OPEN_AN_ISSUE_COPY)).not.toBeInTheDocument();
    expect(
      screen.queryByText(DESCRIBE_WHAT_YOU_WANT_BUILT_COPY)
    ).not.toBeInTheDocument();
  });

  it("does not repeat the button labels in the description", () => {
    render(<MyTasksEmptyState projects={[makeProject()]} />);

    expect(
      screen.getByText("Ready to start something new?")
    ).toBeInTheDocument();
  });

  it("renders the shared design-system empty state, not hand-rolled markup", () => {
    const { container } = render(
      <MyTasksEmptyState projects={[makeProject()]} />
    );

    expect(
      container.querySelector('[data-slot="empty-state"]')
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="empty-icon"]')
    ).toBeInTheDocument();
  });

  it("renders the recency branch on the same design-system empty state", () => {
    const { container } = render(
      <MyTasksEmptyState
        projects={[makeProject()]}
        recencyWindow={{ onShowAll: () => undefined }}
      />
    );

    expect(
      container.querySelector('[data-slot="empty-state"]')
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="empty-icon"]')
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="empty-content"]')
    ).toContainElement(screen.getByRole("button", { name: "Show all time" }));
  });

  it.each([
    ["queue clear", undefined],
    ["no team", undefined],
    ["recency window", { onShowAll: () => undefined }],
  ] as const)(
    "uses theme tokens, never raw Tailwind palette colors (%s)",
    (label, recencyWindow) => {
      const { container } = render(
        <MyTasksEmptyState
          projects={label === "no team" ? [] : [makeProject()]}
          recencyWindow={recencyWindow}
        />
      );

      for (const element of container.querySelectorAll("[class]")) {
        expect(element.getAttribute("class")).not.toMatch(RAW_PALETTE_CLASS);
      }
    }
  );
});
