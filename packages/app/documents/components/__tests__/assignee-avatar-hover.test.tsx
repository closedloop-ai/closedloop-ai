import { AssigneeCell } from "@repo/app/documents/components/table/cells/edit-cells";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { sectionIcon } from "@repo/app/documents/components/table/group-section-icon";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import {
  makeArtifact,
  TEST_USER,
} from "@repo/app/shared/test-fixtures/documents";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { hoverAvatar } from "@repo/design-system/__tests__/support/avatar-hover";
import { GroupSectionHeader } from "@repo/design-system/components/ui/group-section-header";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const ASSIGNEE_NAME = getUserDisplayName(TEST_USER);

afterEach(() => {
  vi.useRealTimers();
});

describe("assignee avatar hover", () => {
  it("names the assignee on the grouped-table section header", () => {
    vi.useFakeTimers();
    render(
      <GroupSectionHeader
        icon={sectionIcon({
          assignee: TEST_USER,
          key: TEST_USER.id,
          label: ASSIGNEE_NAME,
          mode: GroupByMode.Assignee,
        })}
        isOpen
        label={ASSIGNEE_NAME}
        onToggle={vi.fn()}
      />
    );

    hoverAvatar(avatarElement());

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(ASSIGNEE_NAME);
  });

  it("keeps the assignee cell to its own single name tooltip", () => {
    vi.useFakeTimers();
    const item: DocumentRowItem = {
      data: makeArtifact({ assignee: TEST_USER, assigneeId: TEST_USER.id }),
      kind: "document",
    };
    render(<AssigneeCell item={item} />);

    hoverAvatar(avatarElement());

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(ASSIGNEE_NAME);
  });
});

function avatarElement(): Element {
  const avatar = document.querySelector('[data-slot="avatar"]');
  if (!avatar) {
    throw new Error("no avatar rendered");
  }
  return avatar;
}
