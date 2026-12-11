import { ProjectStatus } from "@repo/api/src/types/project";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { useRowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { projectRowMenuContent } from "../project-row-actions";

function ProjectRow({
  onUpdateStatus,
  status,
}: Readonly<{
  onUpdateStatus: (next: ProjectStatus, previous: ProjectStatus) => void;
  status: ProjectStatus;
}>) {
  const menu = useRowContextMenu((projectId: string) =>
    projectRowMenuContent({
      links: {},
      onDelete: vi.fn(),
      onUpdateStatus,
      projectId,
      status,
    })
  );
  return (
    <>
      <div data-testid="project-row" {...menu.rowProps("project-1")}>
        Apollo
      </div>
      {menu.menu}
    </>
  );
}

function openMenu() {
  fireEvent.contextMenu(screen.getByTestId("project-row"));
}

describe("ISS-14491 Projects list row menu: Mark complete", () => {
  it("AC-3 offers Mark complete on a project not yet done and writes Completed", () => {
    const onUpdateStatus = vi.fn();
    render(
      <ProjectRow
        onUpdateStatus={onUpdateStatus}
        status={ProjectStatus.InProgress}
      />,
      { wrapper: AppCoreStoryProviders }
    );
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark complete" }));
    expect(onUpdateStatus).toHaveBeenCalledWith(
      ProjectStatus.Completed,
      ProjectStatus.InProgress
    );
  });

  it.each([ProjectStatus.Completed, ProjectStatus.Archived])(
    "AC-3 hides Mark complete on a project already done (%s, Q-003)",
    (status) => {
      render(<ProjectRow onUpdateStatus={vi.fn()} status={status} />, {
        wrapper: AppCoreStoryProviders,
      });
      openMenu();
      expect(
        screen.getByRole("menuitem", { name: "Delete project" })
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("menuitem", { name: "Mark complete" })
      ).toBeNull();
    }
  );
});
