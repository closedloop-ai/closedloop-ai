import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { NameCell } from "@repo/app/documents/components/table/cells/name-cell";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { RowEditContext } from "@repo/app/documents/components/table/row-edit-context";
import { PROJECT_COMPLETION_EMPTY_SUMMARY } from "@repo/app/projects/lib/project-constants";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  makeArtifact,
  makeRawArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { formatGridCardSelectionLabel } from "@repo/design-system/lib/grid-table-aria";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

const COMPLETION_40_PATTERN = /40%/;
const DRAFTING_PATTERN = /Drafting/;
const IN_REVIEW_OPTION_PATTERN = /^In review$/i;
const ROOT_SLOT_CLASS = "h-auto";
const SLUG_SLOT_SELECTOR = 'span[class*="min-w-[7ch]"]';

function branchItem(overrides: Parameters<typeof makeRawArtifact>[1] = {}) {
  return {
    kind: "branch",
    data: makeRawArtifact(ArtifactType.Branch, {
      name: "Branch name",
      ...overrides,
    }),
  } satisfies DocumentRowItem;
}

function sessionItem(overrides: Parameters<typeof makeRawArtifact>[1] = {}) {
  return {
    kind: "session",
    data: makeRawArtifact(ArtifactType.Session, {
      name: "Session name",
      ...overrides,
    }),
  } satisfies DocumentRowItem;
}

function withUniversalStatus(ui: ReactElement): ReactElement {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      {ui}
    </FeatureFlagAdapterProvider>
  );
}

describe("NameCell project rows", () => {
  it("shows the empty-population summary for a project with no documents or issues", () => {
    const item: DocumentRowItem = {
      kind: "project",
      data: makeProject({
        name: "Empty project",
        completionPercentage: 0,
        completionPopulationEmpty: true,
      }),
    };

    render(<NameCell isSelected={false} item={item} showCheckbox={false} />);

    expect(
      screen.getByRole("img", { name: PROJECT_COMPLETION_EMPTY_SUMMARY })
    ).toBeVisible();
  });

  it("shows a numeric completion summary when the population is not empty", () => {
    const item: DocumentRowItem = {
      kind: "project",
      data: makeProject({ completionPercentage: 40 }),
    };

    render(<NameCell isSelected={false} item={item} showCheckbox={false} />);

    expect(
      screen.queryByRole("img", { name: PROJECT_COMPLETION_EMPTY_SUMMARY })
    ).toBeNull();
    expect(
      screen.getByRole("img", { name: COMPLETION_40_PATTERN })
    ).toBeVisible();
  });

  it("keeps the checkbox visible on a selected row and hover-revealed otherwise", () => {
    const item: DocumentRowItem = {
      kind: "project",
      data: makeProject({ name: "Reveal" }),
    };
    const { rerender } = render(
      <NameCell isSelected={false} item={item} showCheckbox />
    );
    const unselected = screen.getByRole("checkbox").parentElement;
    expect(unselected).toHaveClass("opacity-0");

    rerender(<NameCell isSelected item={item} showCheckbox />);

    expect(screen.getByRole("checkbox").parentElement).toHaveClass(
      "opacity-100"
    );
    expect(screen.getByRole("checkbox").parentElement).not.toHaveClass(
      "opacity-0"
    );
  });

  it("omits the slug in the narrow projection", () => {
    const item: DocumentRowItem = {
      kind: "project",
      data: makeProject({ slug: "PRO-77" }),
    };
    const { rerender } = render(
      <NameCell isSelected={false} item={item} showCheckbox={false} />
    );
    expect(screen.getByText("PRO-77")).toBeVisible();

    rerender(
      <NameCell isSelected={false} item={item} narrow showCheckbox={false} />
    );

    expect(screen.queryByText("PRO-77")).toBeNull();
  });

  it("renders the selection checkbox and hands the click to the selection model", () => {
    const onSelectionChange = vi.fn();
    const item: DocumentRowItem = {
      kind: "project",
      data: makeProject({ id: "project-9", name: "Selectable" }),
    };

    render(
      <NameCell
        isSelected={false}
        item={item}
        onSelectionChange={onSelectionChange}
        showCheckbox
      />
    );
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: formatGridCardSelectionLabel("Selectable", false),
      })
    );

    expect(onSelectionChange).toHaveBeenCalledWith(
      "project-9",
      true,
      expect.anything()
    );
  });
});

describe("NameCell branch and session layouts", () => {
  it.each([
    { label: "branch", item: branchItem() },
    { label: "session", item: sessionItem() },
  ])(
    "keeps status and name but drops the slug and chevron slot in the narrow $label row",
    ({ item }) => {
      const { container } = render(
        <NameCell
          isExpanded={false}
          isSelected={false}
          item={{ ...item, data: { ...item.data, slug: "ISS-5" } }}
          narrow
          showCheckbox
        />
      );

      expect(screen.getByText(item.data.name)).toBeVisible();
      expect(screen.getByRole("img")).toBeVisible();
      expect(screen.queryByText("ISS-5")).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Expand" })
      ).not.toBeInTheDocument();
      expect(container.firstElementChild).toHaveClass(ROOT_SLOT_CLASS);
      expect(container.firstElementChild).toHaveClass("pl-3");
    }
  );

  it("places status before the slug and name in a placement-card row, with an empty slug slot reserved for placement", () => {
    const { container } = render(
      <NameCell
        indentDepth={2}
        isSelected={false}
        item={branchItem({ slug: null })}
        placementCard
        placementSlug
        showCheckbox={false}
      />
    );
    const root = container.firstElementChild;

    expect(root).toHaveClass("flex-wrap");
    expect(screen.getByText("Branch name")).toBeVisible();
    const slugSlot = container.querySelector(SLUG_SLOT_SELECTOR);
    expect(slugSlot).toHaveAttribute("aria-hidden", "true");
    expect(slugSlot).toBeEmptyDOMElement();
    expect(container.querySelector('[style*="width: 56px"]')).not.toBeNull();
  });

  it("renders no slug slot for a placement-less row without a displayable slug", () => {
    const { container } = render(
      <NameCell
        isSelected={false}
        item={sessionItem({ slug: null })}
        showCheckbox={false}
      />
    );

    expect(container.querySelector(SLUG_SLOT_SELECTOR)).toBeNull();
  });
});

describe("NameCell chevron", () => {
  it("renders an inert, unfocusable chevron when the row can expand but has no toggle handler", () => {
    render(
      <NameCell
        isExpanded={false}
        isSelected={false}
        item={sessionItem()}
        showCheckbox={false}
      />
    );
    const chevron = screen.getByRole("button", { name: "Expand" });

    expect(chevron).toHaveAttribute("tabindex", "-1");
    expect(chevron).toHaveClass("cursor-default");
    expect(chevron).toHaveAttribute("aria-expanded", "false");
    expect(() => fireEvent.click(chevron)).not.toThrow();
  });

  it("renders a live chevron that calls the toggle handler and labels the expanded state", () => {
    const onToggleExpand = vi.fn();
    render(
      <NameCell
        isExpanded
        isSelected={false}
        item={sessionItem()}
        onToggleExpand={onToggleExpand}
        showCheckbox={false}
      />
    );
    const chevron = screen.getByRole("button", { name: "Collapse" });

    fireEvent.click(chevron);

    expect(onToggleExpand).toHaveBeenCalledOnce();
    expect(chevron).toHaveAttribute("tabindex", "0");
  });

  it("reserves an empty slot, with no button, for a row that cannot expand", () => {
    const { container } = render(
      <NameCell
        isSelected={false}
        item={sessionItem()}
        reserveChevronSlot
        showCheckbox={false}
      />
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(
      container.querySelector('div[aria-hidden="true"].h-7')
    ).not.toBeNull();
  });

  it("reserves the chevron slot for an indented child row even when not asked to", () => {
    const { container } = render(
      <NameCell
        indentDepth={1}
        isSelected={false}
        item={sessionItem()}
        showCheckbox={false}
      />
    );

    expect(
      container.querySelector('div[aria-hidden="true"].h-7')
    ).not.toBeNull();
  });

  it("renders no chevron slot at all for a flat row that did not ask for one", () => {
    const { container } = render(
      <NameCell isSelected={false} item={sessionItem()} showCheckbox={false} />
    );

    expect(container.querySelector('div[aria-hidden="true"].h-7')).toBeNull();
  });
});

describe("NameCell universal status", () => {
  it("falls back to the stored status word for a Branch status the registry cannot normalize", () => {
    render(
      withUniversalStatus(
        <NameCell
          isSelected={false}
          item={branchItem({ status: "SOMETHING_ELSE" })}
          showCheckbox={false}
        />
      )
    );

    expect(
      screen.getByRole("img", { name: UNKNOWN_STATUS_NAME })
    ).toBeVisible();
  });

  it.each([
    [BranchStatus.Review, ARTIFACT_STATUS_DETAIL.BranchReview],
    [BranchStatus.Blocked, ARTIFACT_STATUS_DETAIL.BranchChangesRequested],
  ])(
    "renders a server-projected %s branch with its canonical status (ISS-13971 ruling)",
    (status, detail) => {
      render(
        withUniversalStatus(
          <NameCell
            isSelected={false}
            item={branchItem({ status })}
            showCheckbox={false}
          />
        )
      );

      expect(
        screen.getByRole("img", {
          name: `${ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.InReview]}, ${ARTIFACT_STATUS_DETAIL_LABELS[detail]}`,
        })
      ).toBeVisible();
    }
  );

  it("commits a status picked in the editor through the row's status handler on the inline-cell surface", async () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({
        id: "doc-7",
        status: DocumentStatus.Draft,
        type: DocumentType.Prd,
      }),
    };
    const onUpdateStatus = vi.fn();
    const user = userEvent.setup();

    render(
      withUniversalStatus(
        <RowEditContext.Provider value={{ onUpdateStatus }}>
          <NameCell isSelected={false} item={item} showCheckbox={false} />
        </RowEditContext.Provider>
      )
    );
    await user.click(screen.getByRole("button", { name: DRAFTING_PATTERN }));
    await user.click(
      await screen.findByRole("menuitem", { name: IN_REVIEW_OPTION_PATTERN })
    );

    expect(onUpdateStatus).toHaveBeenCalledWith(
      "doc-7",
      DocumentStatus.InReview,
      ArtifactStatusEditSurface.InlineCell
    );
  });

  it("renders a read-only icon with no button when the row has no status handler", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({
        status: DocumentStatus.Draft,
        type: DocumentType.Prd,
      }),
    };

    render(
      withUniversalStatus(
        <NameCell isSelected={false} item={item} showCheckbox={false} />
      )
    );

    expect(screen.getByRole("img", { name: DRAFTING_PATTERN })).toBeVisible();
    expect(screen.queryByRole("button", { name: DRAFTING_PATTERN })).toBeNull();
  });
});

const UNKNOWN_STATUS_NAME = /^Unknown, /;
