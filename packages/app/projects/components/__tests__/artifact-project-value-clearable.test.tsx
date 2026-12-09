import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { ArtifactProjectValue } from "@repo/app/projects/components/artifact-project-value";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRequestContext } from "@repo/app/shared/storybook/fixture-fetch";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

const ARTIFACT_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Fixture project",
  slug: "PRO-1",
};
const PROJECT_OPTION = /^Fixture project/;
const CLEAR_ITEM_NAME = "Clear selection";

type Received = { path: string; body: unknown }[];

function renderProject(received: Received, clearable?: boolean) {
  render(
    <AppCoreStoryProviders
      apiRoutes={[
        { method: "GET", path: "/projects", respond: () => [PROJECT] },
        {
          method: "POST",
          path: "/artifact-links/batch-move",
          respond: (context: FixtureRequestContext) => {
            received.push({ path: context.pathname, body: context.body });
            return {
              movedArtifacts: [
                { id: ARTIFACT_ID, type: ArtifactType.Document },
              ],
            };
          },
        },
      ]}
    >
      <ArtifactProjectValue
        artifactId={ARTIFACT_ID}
        clearable={clearable}
        projectId={PROJECT.id}
        projectName={PROJECT.name}
      />
    </AppCoreStoryProviders>
  );
}

describe("ArtifactProjectValue clearable", () => {
  it("moves the artifact into no project when a clearable row is cleared", async () => {
    const received: Received = [];
    renderProject(received, true);

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(
      await screen.findByRole("option", { name: CLEAR_ITEM_NAME })
    );

    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toEqual({
      path: "/artifact-links/batch-move",
      body: {
        artifactId: ARTIFACT_ID,
        targetProjectId: null,
        includeDownstream: false,
        expectedProjectId: PROJECT.id,
        surface: ArtifactStatusEditSurface.Detail,
      },
    });
  });

  it("offers no clear by default", async () => {
    renderProject([]);

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));

    await screen.findByRole("option", { name: PROJECT_OPTION });
    expect(screen.queryByRole("option", { name: CLEAR_ITEM_NAME })).toBeNull();
  });
});
