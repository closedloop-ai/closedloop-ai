import { AssigneeCell } from "@repo/app/documents/components/table/cells/edit-cells";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { sectionIcon } from "@repo/app/documents/components/table/group-section-icon";
import {
  GroupByMode,
  type GroupSectionDescriptor,
} from "@repo/app/documents/lib/group-by";
import {
  makeArtifact,
  TEST_USER,
} from "@repo/app/shared/test-fixtures/documents";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { GroupSectionHeader } from "@repo/design-system/components/ui/group-section-header";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const ASSIGNED_NAME = "Ada Lovelace";
const UNASSIGNED_NAME = "Unassigned";

describe("AssigneeAvatar consumers", () => {
  it("states the assignee ONCE on the grouped-table section header", () => {
    renderSectionHeader(assigneeSection(TEST_USER, ASSIGNED_NAME));

    expect(screen.getByRole("button", { name: ASSIGNED_NAME })).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("states the unassigned group ONCE on its section header", () => {
    renderSectionHeader(assigneeSection(null, UNASSIGNED_NAME));

    expect(screen.getByRole("button", { name: UNASSIGNED_NAME })).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("names the assignee in the read-only assignee cell", () => {
    renderCell(TEST_USER);

    expect(screen.getByText(ASSIGNED_NAME)).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("names the unassigned assignee cell, which renders no name of its own", () => {
    renderCell(null);

    expect(screen.getByRole("img", { name: UNASSIGNED_NAME })).toBeVisible();
  });
});

function assigneeSection(
  assignee: typeof TEST_USER | null,
  label: string
): GroupSectionDescriptor {
  return {
    assignee,
    key: assignee?.id ?? "unassigned",
    label,
    mode: GroupByMode.Assignee,
  };
}

function renderSectionHeader(descriptor: GroupSectionDescriptor) {
  return render(
    <GroupSectionHeader
      icon={sectionIcon(descriptor)}
      isOpen
      label={descriptor.label}
      onToggle={() => {}}
    />
  );
}

function renderCell(assignee: typeof TEST_USER | null) {
  const item: DocumentRowItem = {
    data: makeArtifact({ assignee, assigneeId: assignee?.id ?? null }),
    kind: "document",
  };
  return render(<AssigneeCell item={item} />);
}
