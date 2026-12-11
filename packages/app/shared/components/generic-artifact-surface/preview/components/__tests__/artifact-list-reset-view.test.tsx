// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROJECT_DEFAULT_GROUP_BY } from "../../../../../../projects/lib/project-default-group-by";
import { AuthAdapterProvider } from "../../../../../auth/provider";
import { createStaticAuthAdapter } from "../../../../../auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "../../../../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../../../feature-flags/static-feature-flag-adapter";
import { OWN_RECORD_KEY_SUFFIX } from "../../../../../remembered-view/remembered-view-record-key";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { genericArtifacts } from "../../fixtures";
import {
  ARTIFACT_LIST_DOCUMENTS_VIEW,
  ARTIFACT_LIST_ISSUES_VIEW,
  type ArtifactListRememberedView,
  artifactListProjectView,
} from "../artifact-list-remembered-view";
import { ArtifactListSharedToolbar } from "../artifact-list-shared-toolbar";
import { useGenericArtifactListController } from "../artifact-list-shell-controller";
import { GenericArtifactListView } from "../artifact-shells";
import { SHELL_FLOW_TIMEOUT_MS } from "./support/list-shell-harness";
import { openRadixMenu } from "./support/radix-menu";

const USER = "user_reset";
const VIEW_KEY = "reset-view";
const RECORD_KEY = `artifact-list:${VIEW_KEY}:u:${USER}${OWN_RECORD_KEY_SUFFIX}`;
const RESET_VIEW = "Reset view";

const AUTH = createStaticAuthAdapter({ orgId: "org_reset", userId: USER });
const FLAGS = createStaticFeatureFlagAdapter({ enabledFlags: [] });

const SURFACES: readonly [string, ArtifactListRememberedView][] = [
  ["Documents", ARTIFACT_LIST_DOCUMENTS_VIEW],
  ["Issues", ARTIFACT_LIST_ISSUES_VIEW],
  [
    "Project detail",
    artifactListProjectView("/teams/t/projects/p", PROJECT_DEFAULT_GROUP_BY),
  ],
];

beforeEach(() => {
  globalThis.window.history.replaceState({}, "", "/");
  globalThis.localStorage.clear();
});

afterEach(cleanup);

describe("artifact list Reset view", { timeout: SHELL_FLOW_TIMEOUT_MS }, () => {
  for (const [surface, declaration] of SURFACES) {
    for (const shared of [false, true]) {
      it(`${surface}: the ${shared ? "shared" : "shell"} toolbar's Options menu resets only its own options`, async () => {
        localStorage.setItem(
          RECORD_KEY,
          JSON.stringify({
            columns: ["owner"],
            leadingWidth: 420,
            metrics: [],
            pageSize: 50,
          })
        );
        render(
          <AuthAdapterProvider adapter={AUTH}>
            <FeatureFlagAdapterProvider adapter={FLAGS}>
              <ArtifactPage declaration={declaration} shared={shared} />
            </FeatureFlagAdapterProvider>
          </AuthAdapterProvider>,
          { wrapper: PageUrlNavigation }
        );

        openRadixMenu(screen.getByRole("button", { name: "Options" }));
        fireEvent.click(
          await screen.findByRole("menuitem", { name: RESET_VIEW })
        );

        expect(JSON.parse(localStorage.getItem(RECORD_KEY) ?? "{}")).toEqual({
          columns: null,
          leadingWidth: 420,
          metrics: null,
          pageSize: 50,
        });
      });
    }
  }
});

function ArtifactPage({
  declaration,
  shared,
}: {
  declaration: ArtifactListRememberedView;
  shared: boolean;
}) {
  const controller = useGenericArtifactListController({
    artifacts: genericArtifacts,
    onOpenArtifact: vi.fn(),
    rememberedView: { declaration, key: VIEW_KEY },
  });
  return (
    <GenericArtifactListView
      controller={controller}
      host={
        shared
          ? {
              renderSharedToolbar: (shell) => (
                <ArtifactListSharedToolbar controller={shell} />
              ),
            }
          : {}
      }
    />
  );
}
