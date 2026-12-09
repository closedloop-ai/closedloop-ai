import type {
  ArtifactLinkWithEndpoints,
  CreateArtifactLinkInput,
} from "@repo/api/src/types/artifact";
import type { CustomFieldReferenceTarget } from "@repo/api/src/types/custom-field";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";

export type LinkedArtifactsRequest = Readonly<{
  body: unknown;
  method: string;
  path: string;
  search: string;
}>;

export function linkedArtifactsServer({
  candidates,
  created,
  links: initial,
}: {
  candidates: readonly CustomFieldReferenceTarget[];
  created: (input: CreateArtifactLinkInput) => ArtifactLinkWithEndpoints;
  links: readonly ArtifactLinkWithEndpoints[];
}) {
  let links = [...initial];
  const requests: LinkedArtifactsRequest[] = [];
  const record =
    (respond: FixtureRoute["respond"]): FixtureRoute["respond"] =>
    (context) => {
      requests.push({
        body: context.body,
        method: context.method,
        path: context.pathname,
        search: context.search,
      });
      return respond(context);
    };
  const routes: FixtureRoute[] = [
    {
      method: "GET",
      path: "/artifact-links/resolved",
      respond: record(() => ({ items: links })),
    },
    {
      method: "GET",
      path: "/artifact-links/candidates",
      respond: record(() => ({ hasMore: false, targets: candidates })),
    },
    {
      method: "POST",
      path: "/artifact-links",
      respond: record(({ body }) => {
        const link = created(body as CreateArtifactLinkInput);
        links = [...links, link];
        return link;
      }),
    },
    {
      method: "DELETE",
      path: "/artifact-links/*",
      respond: record(({ pathname }) => {
        links = links.filter((link) => !pathname.endsWith(`/${link.id}`));
        return { deleted: true };
      }),
    },
  ];
  const matching = (method: string, path: string) =>
    requests.filter(
      (request) => request.method === method && request.path.startsWith(path)
    );
  return {
    count: (method: string, path: string) => matching(method, path).length,
    matching,
    requests,
    routes,
  };
}
