import { ArtifactType } from "@repo/api/src/types/artifact";
import { NameCell } from "@repo/app/documents/components/table/cells/name-cell";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  makeArtifact,
  makeRawArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

vi.mock("@repo/app/documents/components/table/row-type-registry", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/app/documents/components/table/row-type-registry")
  >("@repo/app/documents/components/table/row-type-registry");
  return { ...actual, getRowTypeConfig: vi.fn(actual.getRowTypeConfig) };
});

const _DEFAULT_STATUS_ICON_NAME = "In progress";
const STATUS_LABEL = "Active";
const STATUS_DESCRIPTION = "Derived from recent activity";

function sessionItem(): DocumentRowItem {
  return {
    kind: "session",
    data: makeRawArtifact(ArtifactType.Session, { name: "Session name" }),
  };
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

function configWith(
  overrides: Partial<NonNullable<ReturnType<typeof getRowTypeConfig>>>
): NonNullable<ReturnType<typeof getRowTypeConfig>> {
  return {
    badgeLabel: "Session",
    labelClassName: "",
    icon: () => null,
    route: null,
    editable: false,
    deletable: false,
    deleteDialogTitle: "Session",
    deleteDialogDescription: null,
    ...overrides,
  };
}

beforeEach(async () => {
  const actual = await vi.importActual<
    typeof import("@repo/app/documents/components/table/row-type-registry")
  >("@repo/app/documents/components/table/row-type-registry");
  vi.mocked(getRowTypeConfig).mockReset();
  vi.mocked(getRowTypeConfig).mockImplementation(actual.getRowTypeConfig);
});

describe("NameCell status control when the row config carries a description", () => {
  it("renders a button around the universal status icon when the config has a description", () => {
    vi.mocked(getRowTypeConfig).mockReturnValue(
      configWith({
        statusIcon: "in-progress",
        statusLabel: STATUS_LABEL,
        statusDescription: STATUS_DESCRIPTION,
      })
    );

    render(
      withUniversalStatus(
        <NameCell
          isSelected={false}
          item={sessionItem()}
          showCheckbox={false}
        />
      )
    );

    expect(screen.getByRole("button")).toContainElement(
      screen.getByRole("img")
    );
  });

  it("renders the universal status icon with no button when the config has no description", () => {
    render(
      withUniversalStatus(
        <NameCell
          isSelected={false}
          item={sessionItem()}
          showCheckbox={false}
        />
      )
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("img")).toBeVisible();
  });
});

const TYPE_ICON_SELECTOR = "span.h-5.w-5.text-muted-foreground";

describe("NameCell type icon", () => {
  const item: DocumentRowItem = {
    kind: "document",
    data: makeArtifact({ title: "Untyped doc" }),
  };

  it("renders a type icon for a document row the registry knows", () => {
    const { container } = render(
      <NameCell isSelected={false} item={item} showCheckbox={false} />
    );

    expect(container.querySelector(TYPE_ICON_SELECTOR)).not.toBeNull();
  });

  it("renders no type icon, but still the title, when the registry has no config for the row", () => {
    vi.mocked(getRowTypeConfig).mockReturnValue(null);

    const { container } = render(
      <NameCell isSelected={false} item={item} showCheckbox={false} />
    );

    expect(container.querySelector(TYPE_ICON_SELECTOR)).toBeNull();
    expect(screen.getByText("Untyped doc")).toBeVisible();
  });
});
