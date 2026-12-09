import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { ProjectNavOriginProvider } from "@repo/app/projects/hooks/use-project-nav-origin";
import { projectNavOriginFromSearch } from "@repo/app/shared/lib/nav-project-origin";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProjectArtifactParents } from "../project-artifact-title";

const TEAM_ID = "team-1";
const PROJECT_ID = "project-1";
const now = new Date("2026-11-27T00:00:00Z");

afterEach(cleanup);

describe("ProjectArtifactParents navigation origin", () => {
  it("links a parent with the origin project on its URL", () => {
    const navigation = createMemoryNavigation({ orgSlug: "org" });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <ProjectNavOriginProvider projectId={PROJECT_ID} teamId={TEAM_ID}>
          <ProjectArtifactParents parents={[parent()]} />
        </ProjectNavOriginProvider>
      </NavigationProvider>
    );

    const href = screen
      .getByRole("link", { name: "Parent PRD" })
      .getAttribute("href");
    const opened = new URL(String(href), "https://example.test");
    expect(projectNavOriginFromSearch(opened.searchParams)).toEqual({
      teamId: TEAM_ID,
      projectId: PROJECT_ID,
    });
  });
});

function parent(): DetailedArtifact {
  return {
    id: "parent-1",
    organizationId: "org-1",
    projectId: PROJECT_ID,
    type: ArtifactType.Document,
    subtype: ArtifactSubtype.Feature,
    name: "Parent PRD",
    slug: "ISS-1",
    status: IssueStatus.Todo,
    priority: null,
    assigneeId: null,
    assignee: null,
    dueDate: null,
    externalUrl: null,
    sortOrder: 0,
    createdById: "user-1",
    createdAt: now,
    updatedAt: now,
  };
}
