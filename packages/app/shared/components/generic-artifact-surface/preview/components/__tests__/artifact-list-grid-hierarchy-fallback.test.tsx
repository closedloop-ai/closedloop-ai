// @vitest-environment jsdom

import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { type GenericArtifact, genericArtifacts } from "../../fixtures";
import { useGenericArtifactListController } from "../artifact-list-shell-controller";
import { GenericArtifactListView } from "../artifact-shells";

const DISCLOSURE_NAME = /^(Expand|Collapse)/;
let restoreWidth: (() => void) | undefined;

afterEach(() => {
  restoreWidth?.();
  restoreWidth = undefined;
});

it("renders one tree disclosure when a hierarchy host supplies no custom lead", () => {
  const [first, second] = genericArtifacts;
  if (!(first && second)) {
    throw new Error("The hierarchy fixture needs two artifacts");
  }
  const parent = { ...first, parentArtifactId: null };
  const child = { ...second, parentArtifactId: parent.id };
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <BareHierarchyHost artifacts={[parent, child]} />
    </FeatureFlagAdapterProvider>,
    { wrapper: PageUrlNavigation }
  );

  const row = screen
    .getByRole("treegrid")
    .querySelector<HTMLElement>(`[data-grid-row-id="${parent.id}"]`);
  if (!row) {
    throw new Error("The hierarchy root row did not render");
  }
  expect(
    within(row).getAllByRole("button", { name: DISCLOSURE_NAME })
  ).toHaveLength(1);
});

function BareHierarchyHost({ artifacts }: { artifacts: GenericArtifact[] }) {
  const controller = useGenericArtifactListController({
    artifacts,
    hierarchy: { maxVisibleLevels: 4 },
    onOpenArtifact: vi.fn(),
  });
  return (
    <GenericArtifactListView
      controller={controller}
      host={{ hierarchyGrid: true }}
    />
  );
}
