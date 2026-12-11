import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FileIcon } from "lucide-react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  LinkedArtifactGroupsTable,
  type LinkedArtifactTableGroup,
  type LinkedArtifactTableRow,
} from "../artifact-linked-artifacts-table";
import {
  type LinkedArtifactsEditing,
  LinkedArtifactsEditingContext,
} from "../linked-artifacts-editing";

const PRD_ROW = /PRD-1/;
const PLN_ROW = /PLN-1/;
const PRD_ROW_DESCRIPTION = /PRD-1 Fixture: prd-1/;

const row = (key: string): LinkedArtifactTableRow => ({
  key,
  href: null,
  icon: FileIcon,
  slug: key.toUpperCase(),
  name: `Fixture: ${key}`,
});

const TAYLOR = {
  avatarUrl: null,
  email: "taylor@example.com",
  firstName: "Taylor",
  id: "user-1",
  lastName: "Morgan",
};

describe("LinkedArtifactGroupsTable", () => {
  it("ISS-14863 draws Status and Assignee columns and no Relationship column", () => {
    render(
      <LinkedArtifactGroupsTable
        groups={[
          {
            key: "issue",
            heading: "Issues",
            rows: [
              {
                ...row("iss-1"),
                assignee: TAYLOR,
                statusView: artifactStatusView(
                  "iss-1",
                  ArtifactStatusVocabulary.Issue,
                  "DONE"
                ),
              },
              {
                ...row("iss-2"),
                assignee: null,
                statusView: artifactStatusView(
                  "iss-2",
                  ArtifactStatusVocabulary.Issue,
                  "IN_PROGRESS"
                ),
              },
            ],
          },
        ]}
      />
    );
    const group = screen.getByRole("region", { name: "Issues" });
    expect(within(group).getByText("Status")).toBeInTheDocument();
    expect(within(group).getByText("Assignee")).toBeInTheDocument();
    expect(within(group).queryByText("Relationship")).not.toBeInTheDocument();
    expect(within(group).getByText("Done")).toBeInTheDocument();
    expect(within(group).getByText("In progress")).toBeInTheDocument();
    expect(within(group).getByText("Taylor Morgan")).toBeInTheDocument();
    expect(within(group).getByText("Unassigned")).toBeInTheDocument();
  });

  it("ISS-14863 leaves a row's Status and Assignee blank when its artifact has none, and puts a pull request's state in Status", () => {
    render(
      <LinkedArtifactGroupsTable
        groups={[
          {
            key: "sessions",
            heading: "Sessions",
            rows: [row("ses-1")],
          },
          {
            key: "branches",
            heading: "Branches",
            rows: [{ ...row("pr-1"), status: "Merged" }],
          },
        ]}
      />
    );
    const sessions = screen.getByRole("region", { name: "Sessions" });
    expect(within(sessions).getByText("Status")).toBeInTheDocument();
    expect(within(sessions).queryByText("Unassigned")).toBeNull();
    const branches = screen.getByRole("region", { name: "Branches" });
    // Its own cell, not beside the artifact's name.
    expect(within(branches).getByText("Merged").textContent).toBe("Merged");
    expect(
      within(branches).getByText("Fixture: pr-1").parentElement
    ).not.toHaveTextContent("Merged");
    expect(within(branches).queryByText("Unassigned")).toBeNull();
  });

  it("drops the heading and region for a group its host titles, keeping its Status and Assignee columns (ISS-14863)", () => {
    render(
      <LinkedArtifactGroupsTable
        groups={[
          {
            key: "sub-issues",
            heading: "Sub-issues",
            hideHeading: true,
            rows: [
              {
                ...row("iss-1"),
                assignee: null,
                statusView: artifactStatusView(
                  "iss-1",
                  ArtifactStatusVocabulary.Issue,
                  "DONE"
                ),
              },
            ],
          },
        ]}
      />
    );
    expect(screen.getByText("ISS-1")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.queryByText("Sub-issues")).not.toBeInTheDocument();
    expect(screen.getByText("Status")).toBeInTheDocument();
    expect(screen.getByText("Assignee")).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getByText("Unassigned")).toBeInTheDocument();
  });
});

describe("LinkedArtifactGroupsTable inline editing (ISS-12860)", () => {
  const MORE_ACTIONS = { name: "More actions" } as const;
  const groups: LinkedArtifactTableGroup[] = [
    {
      key: "documents",
      heading: "Documents",
      rows: [
        { ...row("prd-1"), href: "/prd-1", linkIds: ["link-a"] },
        { ...row("pln-1"), href: "/pln-1", linkIds: [] },
      ],
    },
  ];

  it("opens Unlink from a removable row's menu and removes that row's link", async () => {
    const onRemove = vi.fn();
    renderEditable(groups, editing({ onRemove }));

    await userEvent.setup().click(screen.getByRole("button", MORE_ACTIONS));
    await userEvent
      .setup()
      .click(await screen.findByRole("menuitem", { name: "Unlink" }));

    expect(onRemove).toHaveBeenCalledExactlyOnceWith(["link-a"]);
  });

  it("ISS-14863 removes every link of a row that stands for several, with one Unlink", async () => {
    const onRemove = vi.fn();
    renderEditable(
      [
        {
          key: "documents",
          heading: "Documents",
          rows: [
            {
              ...row("prd-1"),
              href: "/prd-1",
              linkIds: ["link-produces", "link-relates"],
            },
          ],
        },
      ],
      editing({ onRemove })
    );

    await userEvent.setup().click(screen.getByRole("button", MORE_ACTIONS));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Unlink"]);
    await userEvent.setup().click(items[0] as HTMLElement);

    expect(onRemove).toHaveBeenCalledExactlyOnceWith([
      "link-produces",
      "link-relates",
    ]);
  });

  it("draws no menu on a row with no removable link", () => {
    renderEditable(groups, editing());

    expect(screen.getAllByRole("button", MORE_ACTIONS)).toHaveLength(1);
    const pln = screen.getByRole("link", { name: PLN_ROW });
    expect(within(pln).queryByRole("button")).toBeNull();
  });

  it("describes each menu by its row, so repeated menus stay distinguishable", () => {
    renderEditable(groups, editing());

    expect(
      screen.getByRole("button", MORE_ACTIONS)
    ).toHaveAccessibleDescription(PRD_ROW_DESCRIPTION);
  });

  it("disables Unlink while any of the row's removals is pending", async () => {
    const onRemove = vi.fn();
    renderEditable(
      groups,
      editing({ onRemove, pendingLinkIds: new Set(["link-a"]) })
    );

    await userEvent.setup().click(screen.getByRole("button", MORE_ACTIONS));
    const unlink = await screen.findByRole("menuitem", { name: "Unlink" });
    await userEvent.setup().click(unlink);

    expect(unlink).toHaveAttribute("aria-disabled", "true");
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("keeps a row a single link element with no editing context", () => {
    render(<LinkedArtifactGroupsTable groups={groups} />);

    expect(screen.queryByRole("button", MORE_ACTIONS)).toBeNull();
    const prd = screen.getByRole("link", { name: PRD_ROW });
    expect(within(prd).queryByRole("button")).toBeNull();
    expect(prd).toHaveClass("min-h-12");
  });

  it("AC-16 keeps a removable row's menu after its group collapses and expands", async () => {
    const user = userEvent.setup();
    renderEditable(groups, editing());
    const heading = screen.getByRole("button", { name: "Documents" });

    await user.click(heading);
    expect(screen.queryByRole("button", MORE_ACTIONS)).toBeNull();
    await user.click(heading);

    expect(screen.getAllByRole("button", MORE_ACTIONS)).toHaveLength(1);
    expect(screen.getByRole("link", { name: PLN_ROW })).toBeInTheDocument();
  });
});

describe("LinkedArtifactGroupsTable collapsible groups (ISS-14373)", () => {
  const twoGroups: LinkedArtifactTableGroup[] = [
    {
      key: "documents",
      heading: "Documents",
      rows: [row("prd-1"), row("pln-1")],
    },
    {
      key: "sessions",
      heading: "Sessions",
      rows: [row("ses-1")],
    },
  ];

  it("AC-17 starts every headed group expanded", () => {
    render(<LinkedArtifactGroupsTable groups={twoGroups} />);

    for (const name of ["Documents", "Sessions"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute(
        "aria-expanded",
        "true"
      );
    }
    expect(screen.getByText("PRD-1")).toBeInTheDocument();
    expect(screen.getByText("SES-1")).toBeInTheDocument();
  });

  it("AC-16 collapses and expands one group from its heading, leaving the other alone", async () => {
    const user = userEvent.setup();
    render(<LinkedArtifactGroupsTable groups={twoGroups} />);
    const documents = screen.getByRole("button", { name: "Documents" });

    await user.click(documents);

    expect(documents).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("PRD-1")).toBeNull();
    expect(screen.queryByText("PLN-1")).toBeNull();
    expect(screen.getByRole("button", { name: "Sessions" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(screen.getByText("SES-1")).toBeInTheDocument();

    await user.click(documents);

    expect(documents).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("PRD-1")).toBeInTheDocument();
    expect(screen.getByText("PLN-1")).toBeInTheDocument();
  });

  it("AC-18 names the heading button and the group's region by the section, collapsed or not", async () => {
    const user = userEvent.setup();
    render(<LinkedArtifactGroupsTable groups={twoGroups} />);
    const region = screen.getByRole("region", { name: "Documents" });
    const heading = within(region).getByRole("heading", { level: 3 });
    const toggle = within(heading).getByRole("button", { name: "Documents" });
    expect(within(region).getByText("Status")).toBeInTheDocument();

    toggle.focus();
    await user.keyboard("{Enter}");

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("region", { name: "Documents" })).toBe(region);

    // column labels go with the rows.
    expect(within(region).queryByText("Status")).not.toBeInTheDocument();
  });

  it("AC-16 gives a group with no heading no toggle", () => {
    render(
      <LinkedArtifactGroupsTable
        groups={[
          {
            key: "sub-issues",
            heading: "Sub-issues",
            hideHeading: true,
            rows: [row("iss-1")],
          },
        ]}
      />
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("ISS-1")).toBeInTheDocument();
  });
});

function editing(
  overrides: Partial<LinkedArtifactsEditing> = {}
): LinkedArtifactsEditing {
  return {
    addControl: null,
    onRemove: () => undefined,
    pendingLinkIds: new Set(),
    ...overrides,
  };
}

function renderEditable(
  groups: readonly LinkedArtifactTableGroup[],
  value: LinkedArtifactsEditing
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <LinkedArtifactsEditingContext.Provider value={value}>
      {children}
    </LinkedArtifactsEditingContext.Provider>
  );
  return render(<LinkedArtifactGroupsTable groups={groups} />, { wrapper });
}
