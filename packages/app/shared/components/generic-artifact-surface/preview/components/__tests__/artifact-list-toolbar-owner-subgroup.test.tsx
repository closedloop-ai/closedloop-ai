import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { genericArtifacts } from "../../fixtures";
import { ArtifactListSharedToolbar } from "../artifact-list-shared-toolbar";
import { useGenericArtifactListController } from "../artifact-list-shell-controller";
import { GenericArtifactListView } from "../artifact-shells";
import { renderShell } from "./support/list-shell-harness";
import { openRadixMenu } from "./support/radix-menu";

const TOOLBARS = [
  { name: "the shell toolbar", mount: () => renderShell() },
  { name: "the shared toolbar", mount: () => renderSharedToolbarPage() },
] as const;

afterEach(() => {
  cleanup();
  globalThis.window.history.replaceState({}, "", "/");
});

describe("ISS-13115 Group menu writes on the artifact list toolbars", () => {
  for (const toolbar of TOOLBARS) {
    it(`AC-4 picking Owner as the second level rests it on Custom (${toolbar.name})`, async () => {
      globalThis.window.history.replaceState({}, "", "/?group=status");
      toolbar.mount();
      fireEvent.click(await screen.findByRole("button", { name: "Groups: 1" }));
      openRadixMenu(screen.getByRole("button", { name: "Add subgroup" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Owner" }));
      await waitFor(() =>
        expect(levelOrders()).toEqual({
          Primary: "Status / Custom order",
          Secondary: "Owner / Custom order",
        })
      );
    });

    it(`AC-3 swapping from an explicit Owner Ascending at level 1 keeps Ascending at level 2 (${toolbar.name})`, async () => {
      globalThis.window.history.replaceState(
        {},
        "",
        "/?group=owner&groupOrder=asc&subgroup=status&subgroupOrder=custom"
      );
      toolbar.mount();
      fireEvent.click(await screen.findByRole("button", { name: "Groups: 2" }));
      expect(levelOrders()).toEqual({
        Primary: "Owner / Ascending",
        Secondary: "Status / Custom order",
      });
      const dataTransfer = createDataTransfer();
      fireEvent.dragStart(levelRow("Secondary"), { dataTransfer });
      fireEvent.drop(levelRow("Primary"), { dataTransfer });
      await waitFor(() =>
        expect(levelOrders()).toEqual({
          Primary: "Status / Custom order",
          Secondary: "Owner / Ascending",
        })
      );
    });
  }
});

function levelOrders(): Record<string, string> {
  return Object.fromEntries(
    (["Primary", "Secondary"] as const).map((level) => [
      level,
      `${screen.getByRole("combobox", { name: `${level} grouping field` }).textContent} / ${screen.getByRole("combobox", { name: `${level} group order` }).textContent}`,
    ])
  );
}

function levelRow(level: "Primary" | "Secondary"): HTMLElement {
  const row = screen
    .getByRole("combobox", { name: `${level} grouping field` })
    .closest<HTMLElement>("[draggable]");
  if (!row) {
    throw new Error(`missing ${level} grouping row`);
  }
  return row;
}

function createDataTransfer() {
  const store = new Map<string, string>();
  const types: string[] = [];
  return {
    dropEffect: "none",
    effectAllowed: "none",
    getData: (type: string) => store.get(type) ?? "",
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    types,
  };
}

function SharedToolbarPage() {
  const controller = useGenericArtifactListController({
    artifacts: genericArtifacts,
    controlledArtifacts: true,
    onOpenArtifact: vi.fn(),
  });
  return (
    <GenericArtifactListView
      controller={controller}
      host={{
        renderSharedToolbar: (shell) => (
          <ArtifactListSharedToolbar controller={shell} />
        ),
      }}
    />
  );
}

function renderSharedToolbarPage() {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <SharedToolbarPage />
    </FeatureFlagAdapterProvider>,
    { wrapper: PageUrlNavigation }
  );
}
