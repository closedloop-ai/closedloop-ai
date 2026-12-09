import { AGENTS_REMEMBERED_VIEW } from "@repo/app/agents/lib/agents-remembered-view";
import { SESSIONS_REMEMBERED_VIEW } from "@repo/app/agents/lib/sessions-remembered-view";
import { BRANCHES_REMEMBERED_VIEW } from "@repo/app/branches/lib/branches-remembered-view";
import { MY_TASKS_REMEMBERED_VIEW } from "@repo/app/my-tasks/lib/my-tasks-remembered-view";
import {
  ARTIFACT_LIST_DOCUMENTS_VIEW,
  ARTIFACT_LIST_ISSUES_VIEW,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { describe, expect, it } from "vitest";
import { COMPLETE_SURFACE_REGISTRY } from "../../lib/complete-surface-registry";
import { WEB_SHELL_ROUTE_HREFS } from "../../lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "../../lib/shell-navigation-contract";
import type { RememberedViewDeclaration } from "../remembered-view-declaration";
import type { RememberedFields } from "../remembered-view-field";
import {
  REMEMBERED_VIEW_ROUTE_COVERAGE,
  RememberedViewRouteCoverage,
  rememberedViewListRoutes,
} from "../remembered-view-list-routes";
import { REMEMBERED_VIEW_CONTRACT_SUBJECTS } from "./support/contract-subjects";

const DECLARATIONS: Partial<
  Record<ShellNavigationRouteId, RememberedViewDeclaration<RememberedFields>>
> = {
  [ShellNavigationRouteId.Agents]: AGENTS_REMEMBERED_VIEW,
  [ShellNavigationRouteId.Branches]: BRANCHES_REMEMBERED_VIEW,
  [ShellNavigationRouteId.Documents]: ARTIFACT_LIST_DOCUMENTS_VIEW,
  [ShellNavigationRouteId.Issues]: ARTIFACT_LIST_ISSUES_VIEW,
  [ShellNavigationRouteId.MyTasks]: MY_TASKS_REMEMBERED_VIEW,
  [ShellNavigationRouteId.Sessions]: SESSIONS_REMEMBERED_VIEW,
};

const PENDING_AT_STEP_10: readonly ShellNavigationRouteId[] = [];

describe("remembered-view registry coverage", () => {
  it("classifies exactly the routes the complete-surface registry knows", () => {
    expect(Object.keys(REMEMBERED_VIEW_ROUTE_COVERAGE).sort()).toEqual(
      Object.keys(COMPLETE_SURFACE_REGISTRY).sort()
    );
  });

  it("has a declaration for every declared list route, and none for any other", () => {
    for (const route of rememberedViewListRoutes()) {
      const declared =
        REMEMBERED_VIEW_ROUTE_COVERAGE[route] ===
        RememberedViewRouteCoverage.Declared;
      expect({ declared: DECLARATIONS[route] !== undefined, route }).toEqual({
        declared,
        route,
      });
    }
  });

  it("only shrinks the pending list frozen at Step 10", () => {
    const coverage: Readonly<
      Record<ShellNavigationRouteId, RememberedViewRouteCoverage>
    > = REMEMBERED_VIEW_ROUTE_COVERAGE;
    const pending = rememberedViewListRoutes().filter(
      (route) => coverage[route] === RememberedViewRouteCoverage.Pending
    );
    for (const route of pending) {
      expect(PENDING_AT_STEP_10).toContain(route);
    }
  });

  it("puts every route-registered declaration on the contract subject list", () => {
    const subjects = REMEMBERED_VIEW_CONTRACT_SUBJECTS.map(({ id }) => id);
    for (const declaration of Object.values(DECLARATIONS)) {
      expect(subjects).toContain(declaration.id);
    }
  });

  it("mirrors each declaration's URL only on the route it is registered under", () => {
    for (const route of rememberedViewListRoutes()) {
      expect(DECLARATIONS[route]?.route).toBe(
        DECLARATIONS[route] && WEB_SHELL_ROUTE_HREFS[route]
      );
    }
  });

  it("keeps one declaration id per surface", () => {
    const ids = Object.values(DECLARATIONS).map(
      (declaration) => declaration.id
    );
    expect(new Set(ids).size).toBe(ids.length);
  });
});
