import type { DocumentDetail } from "@repo/api/src/types/document";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { render } from "@testing-library/react";
import {
  collaboratorsRoute,
  DOCUMENT_PATH,
  DocumentShellDetailsHarness,
  documentDetail,
  pickerRoutes,
} from "./document-shell-details-fixtures";

type Recorded = { body: unknown; method: string; path: string };

export function renderDetails({
  document = documentDetail(),
  routes = [],
}: {
  document?: DocumentDetail;
  routes?: FixtureRoute[];
} = {}) {
  const requests: Recorded[] = [];
  const recorded = (route: FixtureRoute): FixtureRoute => ({
    ...route,
    respond: (context) => {
      requests.push({
        body: context.body,
        method: context.method,
        path: context.pathname,
      });
      return route.respond(context);
    },
  });
  render(
    <AppCoreStoryProviders
      apiRoutes={[
        ...routes.map(recorded),
        collaboratorsRoute(),
        ...pickerRoutes,
        recorded({
          method: "PUT",
          path: DOCUMENT_PATH,
          respond: () => document,
        }),
        recorded({
          method: "POST",
          path: "/artifact-links/batch-move",
          respond: () => ({ movedArtifacts: [] }),
        }),
      ]}
    >
      <TooltipProvider>
        <DocumentShellDetailsHarness document={document} />
      </TooltipProvider>
    </AppCoreStoryProviders>
  );
  return {
    writes: (method: string, path: string) =>
      requests.filter(
        (request) => request.method === method && request.path === path
      ),
  };
}

export function row(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-details-field="${id}"]`
  );
  if (!element) {
    throw new Error(`no ${id} row`);
  }
  return element;
}
