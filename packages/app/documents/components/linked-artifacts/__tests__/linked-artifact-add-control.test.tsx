import {
  ArtifactLinkOrigin,
  type ArtifactLinkWithEndpoints,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  ArtifactLinkErrorCode,
  DUPLICATE_ARTIFACT_LINK_MESSAGE,
  SELF_ARTIFACT_LINK_MESSAGE,
} from "@repo/api/src/types/artifact-link-messages";
import type { CustomFieldReferenceTarget } from "@repo/api/src/types/custom-field";
import { ProjectArtifactPlacementErrorReason } from "@repo/api/src/types/project-artifact-placement";
import { ResolvedLinkedArtifactGroupsScope } from "@repo/app/documents/components/resolved-linked-artifact-groups-scope";
import { ApiError, getFriendlyError } from "@repo/app/shared/api/api-error";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import {
  LINKED_ARTIFACT_RELATIONSHIP_LABELS,
  LinkEnd,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";
import { useLinkedArtifactsEditing } from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifacts-editing";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { Toaster, toast } from "@repo/design-system/components/ui/sonner";
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  LINK_REFUSAL_CYCLE,
  LINK_REFUSAL_DUPLICATE,
  LINK_REFUSAL_MAX_DEPTH,
  LINK_REFUSAL_SELF_LINK,
  LINK_REFUSAL_TITLE,
  LINKED_ARTIFACT_ADD_LABEL,
  LINKED_ARTIFACT_SEARCH_LABEL,
} from "../linked-artifact-labels";
import { linkedArtifactsServer } from "./support/linked-artifacts-server";

const ISS_1_ROW = /ISS-1/;
const ISS_2_ROW = /ISS-2/;
const ISS_3_ROW = /ISS-3/;
const LEGACY_FAR_SLUG_ROW = /SLUG-legacy-target/;

const PAGE_ID = "page-doc";
const PAGE = linkEndpoint({ id: PAGE_ID, type: ArtifactType.Document });
const BLOCKED_BY =
  LINKED_ARTIFACT_RELATIONSHIP_LABELS[LinkType.Blocks][LinkEnd.Target];

const NEW_TARGET = candidate("new-target", "ISS-1", "Unlinked issue");
const LEGACY_TARGET = candidate("legacy-target", "ISS-2", "Hand-linked issue");
const SYNCED_TARGET = candidate(
  "synced-target",
  "ISS-3",
  "Webhook-linked issue"
);

function candidate(
  id: string,
  slug: string,
  name: string
): CustomFieldReferenceTarget {
  return {
    artifactType: ArtifactType.Document,
    id,
    name,
    slug,
    status: "",
    subtype: null,
  };
}

function blockedByLink(
  id: string,
  farId: string,
  metadata: ArtifactLinkWithEndpoints["metadata"]
): ArtifactLinkWithEndpoints {
  return {
    ...resolvedLink(
      id,
      LinkType.Blocks,
      linkEndpoint({ id: farId, type: ArtifactType.Document }),
      PAGE
    ),
    metadata,
  };
}

function server(links: ArtifactLinkWithEndpoints[]) {
  return linkedArtifactsServer({
    candidates: [NEW_TARGET, LEGACY_TARGET, SYNCED_TARGET],
    created: (input) =>
      blockedByLink("created", input.sourceId, {
        origin: ArtifactLinkOrigin.Manual,
      }),
    links,
  });
}

function AddControlProbe() {
  return <>{useLinkedArtifactsEditing()?.addControl}</>;
}

function renderControl(routes: FixtureRoute[]) {
  render(
    <AppCoreStoryProviders apiRoutes={routes}>
      <ResolvedLinkedArtifactGroupsScope
        artifactId={PAGE_ID}
        readsCloud
        toGroups={() => []}
      >
        {() => <AddControlProbe />}
      </ResolvedLinkedArtifactGroupsScope>
    </AppCoreStoryProviders>
  );
}

function renderControlWithAppClient(routes: FixtureRoute[]) {
  render(
    <AppCoreStoryProviders apiRoutes={routes}>
      <QueryClientProvider client={makeQueryClient({ gcTime: 0 })}>
        <ResolvedLinkedArtifactGroupsScope
          artifactId={PAGE_ID}
          readsCloud
          toGroups={() => []}
        >
          {() => <AddControlProbe />}
        </ResolvedLinkedArtifactGroupsScope>
      </QueryClientProvider>
      <Toaster />
    </AppCoreStoryProviders>
  );
}

function refusingPost(
  status: number,
  error: string,
  code?: string
): FixtureRoute {
  return {
    code,
    error,
    method: "POST",
    path: "/artifact-links",
    respond: () => null,
    status,
  };
}

function renderedToasts() {
  return document.querySelectorAll("[data-sonner-toast]");
}

async function openBlockedBy(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: LINKED_ARTIFACT_ADD_LABEL })
  );
  await user.click(await screen.findByRole("menuitem", { name: BLOCKED_BY }));
  return screen.findByRole("textbox", { name: LINKED_ARTIFACT_SEARCH_LABEL });
}

describe("LinkedArtifactAddControl (ISS-12860)", () => {
  it("searches the page's candidates by what was typed", async () => {
    const api = server([]);
    renderControl(api.routes);
    const user = userEvent.setup();

    await user.type(await openBlockedBy(user), "plan");

    await waitFor(() =>
      expect(
        api.requests.some(
          (r) =>
            r.path === "/artifact-links/candidates" &&
            new URLSearchParams(r.search).get("artifactId") === PAGE_ID &&
            new URLSearchParams(r.search).get("query") === "plan"
        )
      ).toBe(true)
    );
  });

  it("links an unselected candidate on the chosen relationship, then rereads the links", async () => {
    const api = server([]);
    renderControl(api.routes);
    const user = userEvent.setup();
    await openBlockedBy(user);
    const reads = api.count("GET", "/artifact-links/resolved");

    await user.click(await screen.findByRole("button", { name: ISS_1_ROW }));

    await waitFor(() => expect(api.count("POST", "/artifact-links")).toBe(1));
    expect(api.requests.find((r) => r.method === "POST")?.body).toEqual({
      sourceId: NEW_TARGET.id,
      targetId: PAGE_ID,
      linkType: LinkType.Blocks,
    });
    await waitFor(() =>
      expect(api.count("GET", "/artifact-links/resolved")).toBeGreaterThan(
        reads
      )
    );
  });

  it("unlinks a selected candidate whose link was made by hand, then rereads the links", async () => {
    const api = server([blockedByLink("legacy-link", LEGACY_TARGET.id, null)]);
    renderControl(api.routes);
    const user = userEvent.setup();
    await openBlockedBy(user);
    const legacy = await screen.findByRole("button", { name: ISS_2_ROW });
    expect(legacy).toHaveAttribute("aria-pressed", "true");
    const reads = api.count("GET", "/artifact-links/resolved");

    await user.click(legacy);

    await waitFor(() =>
      expect(
        api.requests.filter((r) => r.method === "DELETE").map((r) => r.path)
      ).toEqual(["/artifact-links/legacy-link"])
    );
    await waitFor(() =>
      expect(api.count("GET", "/artifact-links/resolved")).toBeGreaterThan(
        reads
      )
    );
  });

  it("locks a candidate whose link a sync would re-create", async () => {
    const api = server([
      blockedByLink("synced-link", SYNCED_TARGET.id, {
        origin: ArtifactLinkOrigin.GithubPullRequestReference,
      }),
    ]);
    renderControl(api.routes);
    const user = userEvent.setup();
    await openBlockedBy(user);
    const synced = await screen.findByRole("button", { name: ISS_3_ROW });
    expect(synced).toHaveAttribute("aria-pressed", "true");
    expect(synced).toHaveAttribute("aria-disabled", "true");

    await user.click(synced);

    expect(api.count("DELETE", "/artifact-links")).toBe(0);
    expect(api.count("POST", "/artifact-links")).toBe(0);
  });

  it("draws an already-linked artifact the candidate page left out, checked", async () => {
    const api = linkedArtifactsServer({
      candidates: [NEW_TARGET],
      created: () => blockedByLink("created", NEW_TARGET.id, null),
      links: [blockedByLink("legacy-link", LEGACY_TARGET.id, null)],
    });
    renderControl(api.routes);
    await openBlockedBy(userEvent.setup());

    expect(
      await screen.findByRole("button", { name: LEGACY_FAR_SLUG_ROW })
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: ISS_1_ROW })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("locks a candidate while its link is being created", async () => {
    const api = server([]);
    let posts = 0;
    renderControl([
      {
        method: "POST",
        path: "/artifact-links",
        respond: () => {
          posts += 1;
          return new Promise<never>(() => undefined);
        },
      },
      ...api.routes,
    ]);
    const user = userEvent.setup();
    await openBlockedBy(user);
    const target = await screen.findByRole("button", { name: ISS_1_ROW });

    await user.click(target);
    await waitFor(() =>
      expect(target).toHaveAttribute("aria-disabled", "true")
    );
    await user.click(target);

    expect(posts).toBe(1);
  });

  it("keeps a created link's candidate locked until the links reread, while another candidate links", async () => {
    const api = server([]);
    let rereading = false;
    renderControl([
      {
        method: "GET",
        path: "/artifact-links/resolved",
        respond: () => {
          if (api.count("POST", "/artifact-links") === 0) {
            return { items: [] };
          }
          rereading = true;
          return new Promise<never>(() => undefined);
        },
      },
      ...api.routes,
    ]);
    const user = userEvent.setup();
    await openBlockedBy(user);
    const first = await screen.findByRole("button", { name: ISS_1_ROW });

    await user.click(first);
    await waitFor(() => expect(rereading).toBe(true));
    await user.click(screen.getByRole("button", { name: ISS_2_ROW }));
    await waitFor(() => expect(api.count("POST", "/artifact-links")).toBe(2));
    await user.click(first);
    await user.click(screen.getByRole("button", { name: ISS_3_ROW }));

    await waitFor(() => expect(api.count("POST", "/artifact-links")).toBe(3));
    expect(
      api
        .matching("POST", "/artifact-links")
        .map((request) => (request.body as { sourceId: string }).sourceId)
    ).toEqual([NEW_TARGET.id, LEGACY_TARGET.id, SYNCED_TARGET.id]);
    expect(first).toHaveAttribute("aria-disabled", "true");
  });

  describe("a refused link (Link editor refusal toast copy, Kerensa Whitlock, 2026-10-29)", () => {
    afterEach(() => {
      toast.dismiss();
    });

    async function addThrough(route: FixtureRoute) {
      renderControlWithAppClient([route, ...server([]).routes]);
      const user = userEvent.setup();
      await openBlockedBy(user);
      await user.click(await screen.findByRole("button", { name: ISS_1_ROW }));
    }

    it.each([
      [
        "a hierarchy loop",
        refusingPost(
          400,
          "Placement would create a cycle",
          ProjectArtifactPlacementErrorReason.Cycle
        ),
        LINK_REFUSAL_CYCLE,
      ],
      [
        "a hierarchy too deep",
        refusingPost(
          400,
          "Placement would exceed the maximum depth",
          ProjectArtifactPlacementErrorReason.MaxDepth
        ),
        LINK_REFUSAL_MAX_DEPTH,
      ],
      [
        "a duplicate link",
        refusingPost(409, DUPLICATE_ARTIFACT_LINK_MESSAGE),
        LINK_REFUSAL_DUPLICATE,
      ],
      [
        "a self-link the validator refused",
        refusingPost(400, `targetId: ${SELF_ARTIFACT_LINK_MESSAGE}`),
        LINK_REFUSAL_SELF_LINK,
      ],
      [
        "a self-link the service refused",
        refusingPost(400, SELF_ARTIFACT_LINK_MESSAGE),
        LINK_REFUSAL_SELF_LINK,
      ],
      [
        "a self-link named by its code",
        refusingPost(400, "Refused", ArtifactLinkErrorCode.SelfLink),
        LINK_REFUSAL_SELF_LINK,
      ],
    ])("names %s in one toast", async (_case, route, description) => {
      await addThrough(route);

      expect(await screen.findByText(description)).toBeInTheDocument();
      expect(screen.getByText(LINK_REFUSAL_TITLE)).toBeInTheDocument();
      expect(renderedToasts()).toHaveLength(1);
    });

    it.each([
      ["a server failure", 500, "Database unavailable"],
      ["any other bad request", 400, "linkType: Invalid option"],
    ])("leaves %s on the shared error toast", async (_case, status, error) => {
      await addThrough(refusingPost(status, error));
      const shared = getFriendlyError(new ApiError(error, status));

      expect(await screen.findByText(shared.title)).toBeInTheDocument();
      expect(screen.queryByText(LINK_REFUSAL_TITLE)).not.toBeInTheDocument();
      expect(renderedToasts()).toHaveLength(1);
    });
  });

  it("returns focus to the add control when the picker closes", async () => {
    renderControl(server([]).routes);
    const user = userEvent.setup();
    await openBlockedBy(user);

    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: LINKED_ARTIFACT_ADD_LABEL })
      ).toHaveFocus()
    );
  });

  it("returns focus to the add control when the relationship menu is cancelled", async () => {
    renderControl(server([]).routes);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: LINKED_ARTIFACT_ADD_LABEL })
    );
    await screen.findByRole("menuitem", { name: BLOCKED_BY });

    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: LINKED_ARTIFACT_ADD_LABEL })
      ).toHaveFocus()
    );
  });

  describe("one write lock shared with the row Unlink", () => {
    const LEGACY_LINK_ID = "legacy-link";
    const ROW_UNLINK = "row unlink";

    function RowUnlinkProbe() {
      const editing = useLinkedArtifactsEditing();
      return (
        <>
          {editing?.addControl}
          <button
            onClick={() => editing?.onRemove([LEGACY_LINK_ID])}
            type="button"
          >
            {ROW_UNLINK}
          </button>
        </>
      );
    }

    function renderWithRowUnlink() {
      const deletes = { count: 0 };
      const api = server([
        blockedByLink(LEGACY_LINK_ID, LEGACY_TARGET.id, null),
      ]);
      render(
        <AppCoreStoryProviders
          apiRoutes={[
            {
              method: "DELETE",
              path: `/artifact-links/${LEGACY_LINK_ID}`,
              respond: () => {
                deletes.count += 1;
                return new Promise<never>(() => undefined);
              },
            },
            ...api.routes,
          ]}
        >
          <ResolvedLinkedArtifactGroupsScope
            artifactId={PAGE_ID}
            readsCloud
            toGroups={() => []}
          >
            {() => <RowUnlinkProbe />}
          </ResolvedLinkedArtifactGroupsScope>
        </AppCoreStoryProviders>
      );
      return deletes;
    }

    it("ignores the row Unlink while the picker is removing the same link", async () => {
      const deletes = renderWithRowUnlink();
      const user = userEvent.setup();
      await openBlockedBy(user);
      await user.click(await screen.findByRole("button", { name: ISS_2_ROW }));
      await waitFor(() => expect(deletes.count).toBe(1));
      await user.keyboard("{Escape}");

      await user.click(screen.getByRole("button", { name: ROW_UNLINK }));

      expect(deletes.count).toBe(1);
    });

    it("locks the picker's candidate while the row Unlink removes its link", async () => {
      const deletes = renderWithRowUnlink();
      const user = userEvent.setup();
      await openBlockedBy(user);
      await screen.findByRole("button", { name: ISS_2_ROW });
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: ROW_UNLINK }));
      await waitFor(() => expect(deletes.count).toBe(1));
      await openBlockedBy(user);
      const legacy = await screen.findByRole("button", { name: ISS_2_ROW });

      await user.click(legacy);

      expect(legacy).toHaveAttribute("aria-disabled", "true");
      expect(deletes.count).toBe(1);
    });
  });
});
