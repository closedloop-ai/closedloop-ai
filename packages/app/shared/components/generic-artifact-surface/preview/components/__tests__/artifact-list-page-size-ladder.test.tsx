// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROJECT_DEFAULT_GROUP_BY } from "../../../../../../projects/lib/project-default-group-by";
import { AuthAdapterProvider } from "../../../../../auth/provider";
import { createStaticAuthAdapter } from "../../../../../auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "../../../../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../../../feature-flags/static-feature-flag-adapter";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "../../../../../lib/feature-flags";
import { OWN_RECORD_KEY_SUFFIX } from "../../../../../remembered-view/remembered-view-record-key";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { genericArtifacts } from "../../fixtures";
import { artifactListProjectView } from "../artifact-list-remembered-view";
import { useGenericArtifactListController } from "../artifact-list-shell-controller";
import { GenericArtifactListView } from "../artifact-shells";

const USER = "user_ladder";
const VIEW_KEY = "ladder-view";
const RECORD_KEY = `artifact-list:${VIEW_KEY}:u:${USER}${OWN_RECORD_KEY_SUFFIX}`;
const AUTH = createStaticAuthAdapter({ orgId: "org_ladder", userId: USER });

beforeEach(() => {
  globalThis.window.history.replaceState({}, "", "/");
  globalThis.localStorage.clear();
});

afterEach(cleanup);

function renderList(enabledFlags: readonly string[], storedPageSize?: number) {
  if (storedPageSize !== undefined) {
    localStorage.setItem(
      RECORD_KEY,
      JSON.stringify({ pageSize: storedPageSize })
    );
  }
  render(
    <AuthAdapterProvider adapter={AUTH}>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [...enabledFlags],
        })}
      >
        <LadderList />
      </FeatureFlagAdapterProvider>
    </AuthAdapterProvider>,
    { wrapper: PageUrlNavigation }
  );
}

function offeredLadder(): string {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Rows per page" }), {
    key: "ArrowDown",
  });
  return screen
    .getAllByRole("option")
    .map((option) => Number.parseInt(option.textContent ?? "", 10))
    .join(",");
}

function LadderList() {
  const controller = useGenericArtifactListController({
    artifacts: genericArtifacts,
    onOpenArtifact: vi.fn(),
    rememberedView: { declaration: PROJECT_VIEW, key: VIEW_KEY },
  });
  return (
    <>
      <output data-testid="page-size">{controller.pageSize}</output>
      <GenericArtifactListView controller={controller} host={{}} />
    </>
  );
}

describe("AC-3: the shared list reads the flag-gated rows-per-page ladder (ISS-14150)", () => {
  it("AC-3: with the ladder flag off the list offers 25/50/100", () => {
    renderList([]);
    expect(offeredLadder()).toBe("25,50,100");
  });

  it("AC-3: with the ladder flag on the list offers 25/50/100/250/500", () => {
    renderList([TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY]);
    expect(offeredLadder()).toBe("25,50,100,250,500");
  });

  it("AC-3: another flag does not open the ladder", () => {
    renderList(["some-other-flag"]);
    expect(offeredLadder()).toBe("25,50,100");
  });

  it("AC-3: a remembered 500 is kept with the flag on and shown in the footer", () => {
    renderList([TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY], 500);
    expect(screen.getByTestId("page-size").textContent).toBe("500");
    expect(
      screen.getByRole("combobox", { name: "Rows per page" }).textContent
    ).toBe("500 / page");
  });

  it("AC-3: a remembered 500 resolves to 100 while the flag is off", () => {
    renderList([], 500);
    expect(screen.getByTestId("page-size").textContent).toBe("100");
    expect(
      screen.getByRole("combobox", { name: "Rows per page" }).textContent
    ).toBe("100 / page");
  });
});

const PROJECT_VIEW = artifactListProjectView(
  "/teams/t/projects/p",
  PROJECT_DEFAULT_GROUP_BY
);
