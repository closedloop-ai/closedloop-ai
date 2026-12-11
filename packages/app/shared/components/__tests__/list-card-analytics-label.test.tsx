import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../test-fixtures/page-url-navigation";
import { listRow } from "../generic-artifact-surface/preview/components/__tests__/support/list-controller-harness";
import { useGenericArtifactListController } from "../generic-artifact-surface/preview/components/artifact-list-shell-controller";
import { GenericArtifactListView } from "../generic-artifact-surface/preview/components/artifact-shells";
import { ArtifactKind } from "../generic-artifact-surface/preview/fixtures";

const NARROW_WIDTH_PX = 390;
const SELECT_EVENT_PREFIX = "Select ";
let restoreWidth: (() => void) | undefined;
let restoreViewport: (() => void) | undefined;

beforeEach(() => {
  restoreWidth = stubContainerWidthPx(NARROW_WIDTH_PX);
});
afterEach(() => {
  cleanup();
  restoreWidth?.();
  restoreWidth = undefined;
  restoreViewport?.();
  restoreViewport = undefined;
});

function ArtifactPage({ kind }: { kind: ArtifactKind }) {
  const controller = useGenericArtifactListController({
    artifacts: [listRow("one", { kind })],
    controlledArtifacts: true,
    onOpenArtifact: vi.fn(),
  });
  return <GenericArtifactListView controller={controller} host={{}} />;
}

function renderNarrow(kind: ArtifactKind, enabledFlags: string[]) {
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <ArtifactPage kind={kind} />
    </FeatureFlagAdapterProvider>,
    { wrapper: PageUrlNavigation }
  );
}

function selectEventLabels(): string[] {
  return [...document.querySelectorAll("[data-analytics-label]")]
    .map((element) => element.getAttribute("data-analytics-label") ?? "")
    .filter((label) => label.startsWith(SELECT_EVENT_PREFIX));
}

describe("narrow list selection analytics after the shared lead label", () => {
  it.each([ArtifactKind.Document, ArtifactKind.Issue])(
    "%s narrow rows with gridview on report main's event name",
    (kind) => {
      restoreViewport = stubResponsiveNarrowViewport(true).restore;
      renderNarrow(kind, []);
      expect(selectEventLabels()).toEqual(["Select row"]);
    }
  );
});
