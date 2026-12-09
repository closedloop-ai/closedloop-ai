import type { Artifact } from "@repo/api/src/types/artifact";
import { ArtifactType } from "@repo/api/src/types/artifact";
import type { TagSummary } from "@repo/api/src/types/tag";
import { TagColor } from "@repo/api/src/types/tag";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const mockUseFeatureFlagEnabled = vi.fn();

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (flag: string) => mockUseFeatureFlagEnabled(flag),
  useFeatureFlagEnabledOptional: () => false,
}));

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

vi.mock("@repo/app/tags/hooks/use-tags", () => ({
  useTags: vi.fn(() => ({ data: [], isLoading: false })),
  useApplyTag: vi.fn(() => ({ mutate: vi.fn() })),
  useRemoveTag: vi.fn(() => ({ mutate: vi.fn() })),
  useCreateTag: vi.fn(() => ({ mutate: vi.fn() })),
  useUpdateTag: vi.fn(() => ({ mutate: vi.fn() })),
  tagKeys: {
    all: ["tags"],
    lists: () => ["tags", "list"],
    list: () => ["tags", "list", {}],
    details: () => ["tags", "detail"],
    detail: (id: string) => ["tags", "detail", id],
  },
}));

import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import { DocumentColumn as Col } from "@repo/app/shared/hooks/use-column-visibility";
import {
  makeArtifact,
  makeFeatureArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";

const ADD_TAG_PATTERN = /add tag/i;

const TAG_BLUE: TagSummary = {
  id: "t1",
  name: "backend",
  color: TagColor.Blue,
};
const TAG_RED: TagSummary = { id: "t2", name: "urgent", color: TagColor.Red };
const TAG_GREEN: TagSummary = {
  id: "t3",
  name: "platform",
  color: TagColor.Green,
};

function renderTagsColumn(item: DocumentRowItem) {
  return render(<DocumentRow item={item} visibleColumns={[Col.Tags]} />);
}

function renderTagsColumnWithNav(item: DocumentRowItem) {
  const nav = createMemoryNavigation({ orgSlug: "test-org" });
  rtlRender(
    <NavigationProvider adapter={nav.adapter}>
      <DocumentRow item={item} visibleColumns={[Col.Tags]} />
    </NavigationProvider>
  );
  return nav;
}

describe("TagsCell", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    mockUseFeatureFlagEnabled.mockReturnValue(true);
  });

  describe("non-project rows", () => {
    it("renders a button trigger that opens the TagPicker popover for an artifact row", () => {
      const item: DocumentRowItem = {
        kind: "document",
        data: makeArtifact({ tags: [] }),
      };
      const { container } = renderTagsColumn(item);

      const buttons = container.querySelectorAll(
        "button[data-slot='popover-trigger']"
      );
      expect(buttons.length).toBeGreaterThanOrEqual(1);
    });

    it("renders applied tag chips inside the trigger for an artifact row", () => {
      const item: DocumentRowItem = {
        kind: "document",
        data: makeArtifact({ tags: [TAG_BLUE, TAG_RED] }),
      };
      renderTagsColumn(item);

      expect(screen.getByText("backend")).toBeInTheDocument();
      expect(screen.getByText("urgent")).toBeInTheDocument();
    });

    it("caps the chips and names the overflow instead of widening the cell", () => {
      const item: DocumentRowItem = {
        kind: "document",
        data: makeArtifact({ tags: [TAG_BLUE, TAG_RED, TAG_GREEN] }),
      };
      renderTagsColumn(item);

      expect(
        screen.getByRole("button", { name: TAG_BLUE.name })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: TAG_RED.name })
      ).toBeInTheDocument();
      expect(screen.getByText("+1")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: TAG_GREEN.name })
      ).not.toBeInTheDocument();
      expect(screen.getByText(TAG_GREEN.name)).toBeInTheDocument();
    });

    it("still routes a visible chip to that tag's search", () => {
      const item: DocumentRowItem = {
        kind: "document",
        data: makeArtifact({ tags: [TAG_BLUE, TAG_RED, TAG_GREEN] }),
      };
      const nav = renderTagsColumnWithNav(item);

      fireEvent.click(screen.getByRole("button", { name: TAG_BLUE.name }));

      expect(nav.getCurrentHref()).toBe(
        `/test-org/search?tagId=${TAG_BLUE.id}`
      );
    });

    it("renders applied tag chips inside the trigger for a feature row", () => {
      const item: DocumentRowItem = {
        kind: "document",
        data: makeFeatureArtifact({ tags: [TAG_BLUE] }),
      };
      renderTagsColumn(item);

      expect(screen.getByText("backend")).toBeInTheDocument();
    });

    it("stops click propagation from the trigger button", () => {
      const item: DocumentRowItem = {
        kind: "document",
        data: makeArtifact({ tags: [] }),
      };
      const parentOnClick = vi.fn();
      const { container } = render(
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: test wrapper
        <div onClick={parentOnClick}>
          <DocumentRow item={item} visibleColumns={[Col.Tags]} />
        </div>
      );

      const trigger = container.querySelector(
        "button[data-slot='popover-trigger']"
      ) as HTMLButtonElement;
      expect(trigger).toBeInTheDocument();

      fireEvent.click(trigger);

      expect(parentOnClick).not.toHaveBeenCalled();
    });
  });

  describe("project rows", () => {
    it("renders tag chips directly without a TagPicker trigger button for a project row", () => {
      const item: DocumentRowItem = {
        kind: "project",
        data: makeProject(),
      };
      const { container } = renderTagsColumn(item);

      expect(
        container.querySelector("button[data-slot='popover-trigger']")
      ).not.toBeInTheDocument();
    });

    it("renders a plain container (no interactive trigger) when the project has no tags", () => {
      const item: DocumentRowItem = {
        kind: "project",
        data: makeProject(),
      };
      renderTagsColumn(item);

      expect(
        screen.queryByRole("button", { name: ADD_TAG_PATTERN })
      ).not.toBeInTheDocument();
    });
  });

  describe("feature flag gating", () => {
    it("renders TagPicker trigger button when artifact-tags is enabled", () => {
      const item: DocumentRowItem = {
        kind: "document",
        data: makeArtifact({ tags: [] }),
      };
      const { container } = renderTagsColumn(item);

      expect(
        container.querySelector("button[data-slot='popover-trigger']")
      ).toBeInTheDocument();
    });
  });

  describe("branch rows", () => {
    it("renders tag chips without a TagPicker trigger button for a branch row", () => {
      const data: Artifact = {
        id: "branch-1",
        type: ArtifactType.Branch,
        subtype: null,
        name: "Branch 1",
        slug: null,
        externalUrl: "https://github.com/org/repo/pull/42",
        organizationId: "org-1",
        projectId: "project-1",
        status: "ACTIVE",
        priority: null,
        assigneeId: null,
        assignee: null,
        createdById: "user-1",
        dueDate: null,
        sortOrder: null,
        createdAt: new Date("2024-01-01"),
        updatedAt: new Date("2024-01-02"),
      };
      const item: DocumentRowItem = { kind: "branch", data };
      const { container } = renderTagsColumn(item);

      expect(
        container.querySelector("button[data-slot='popover-trigger']")
      ).not.toBeInTheDocument();
    });
  });
});
