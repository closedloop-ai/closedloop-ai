import { useLinkedArtifactsEditing } from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifacts-editing";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { ResolvedLinkedArtifactGroupsScope } from "../resolved-linked-artifact-groups-scope";

const PAGE_ID = "page-artifact";
const LINK_ID = "link-1";
const SECOND_LINK_ID = "link-2";
const EDITING_TEST_ID = "editing-probe";
const REMOVE_TEST_ID = "remove-probe";
const REMOVE_BOTH_TEST_ID = "remove-both-probe";

function EditingProbe() {
  const editing = useLinkedArtifactsEditing();
  if (!editing) {
    return <span data-editing="off" data-testid={EDITING_TEST_ID} />;
  }
  return (
    <span data-editing="on" data-testid={EDITING_TEST_ID}>
      <button
        data-pending={editing.pendingLinkIds.has(LINK_ID) ? "yes" : "no"}
        data-testid={REMOVE_TEST_ID}
        onClick={() => editing.onRemove([LINK_ID])}
        type="button"
      />
      <button
        data-testid={REMOVE_BOTH_TEST_ID}
        onClick={() => editing.onRemove([LINK_ID, SECOND_LINK_ID])}
        type="button"
      />
    </span>
  );
}

function scope({
  onLinksChanged,
  readsCloud = true,
}: {
  onLinksChanged?: () => void;
  readsCloud?: boolean;
} = {}): ReactElement {
  return (
    <ResolvedLinkedArtifactGroupsScope
      artifactId={PAGE_ID}
      onLinksChanged={onLinksChanged}
      readsCloud={readsCloud}
      toGroups={() => []}
    >
      {() => <EditingProbe />}
    </ResolvedLinkedArtifactGroupsScope>
  );
}

function resolvedRoute(overrides: Partial<FixtureRoute> = {}): FixtureRoute {
  return {
    method: "GET",
    path: "/artifact-links/resolved",
    respond: () => ({ items: [] }),
    ...overrides,
  };
}

function deleteRoute(calls: string[], status?: number): FixtureRoute {
  return {
    method: "DELETE",
    path: "/artifact-links/*",
    respond: ({ pathname }) => {
      calls.push(pathname);
      return { deleted: true };
    },
    ...(status ? { status } : {}),
  };
}

function probe(): HTMLElement {
  return screen.getByTestId(EDITING_TEST_ID);
}

describe("ResolvedLinkedArtifactGroupsScope editing (ISS-12860)", () => {
  it("provides editing once the read has settled", async () => {
    render(
      <AppCoreStoryProviders apiRoutes={[resolvedRoute()]}>
        {scope()}
      </AppCoreStoryProviders>
    );

    await waitFor(() => expect(probe()).toHaveAttribute("data-editing", "on"));
  });

  it("provides none while the read is pending", () => {
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          resolvedRoute({ respond: () => new Promise<never>(() => undefined) }),
        ]}
      >
        {scope()}
      </AppCoreStoryProviders>
    );

    expect(probe()).toHaveAttribute("data-editing", "off");
  });

  it("provides none when the read fails", async () => {
    let reads = 0;
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          resolvedRoute({
            respond: () => {
              reads += 1;
              return null;
            },
            status: 500,
          }),
        ]}
      >
        {scope()}
      </AppCoreStoryProviders>
    );

    await waitFor(() => expect(reads).toBe(1));
    await waitFor(() => expect(probe()).toHaveAttribute("data-editing", "off"));
  });

  it("provides none off the cloud source", () => {
    render(
      <AppCoreStoryProviders apiRoutes={[resolvedRoute()]}>
        {scope({ readsCloud: false })}
      </AppCoreStoryProviders>
    );

    expect(probe()).toHaveAttribute("data-editing", "off");
  });

  it("provides none without an API port", () => {
    render(scope(), {
      wrapper: createWrapperWithClient(createTestQueryClient()),
    });

    expect(probe()).toHaveAttribute("data-editing", "off");
  });

  it("tells the host after a removal succeeds", async () => {
    const deletes: string[] = [];
    const onLinksChanged = vi.fn();
    render(
      <AppCoreStoryProviders
        apiRoutes={[resolvedRoute(), deleteRoute(deletes)]}
      >
        {scope({ onLinksChanged })}
      </AppCoreStoryProviders>
    );

    await userEvent.setup().click(await screen.findByTestId(REMOVE_TEST_ID));

    await waitFor(() => expect(onLinksChanged).toHaveBeenCalledTimes(1));
    expect(deletes).toEqual([`/artifact-links/${LINK_ID}`]);
  });

  it("ISS-14863 removes every link of a merged row, one delete each, and tells the host once", async () => {
    const deletes: string[] = [];
    const onLinksChanged = vi.fn();
    render(
      <AppCoreStoryProviders
        apiRoutes={[resolvedRoute(), deleteRoute(deletes)]}
      >
        {scope({ onLinksChanged })}
      </AppCoreStoryProviders>
    );

    await userEvent
      .setup()
      .click(await screen.findByTestId(REMOVE_BOTH_TEST_ID));

    await waitFor(() => expect(onLinksChanged).toHaveBeenCalledTimes(1));
    expect([...deletes].sort()).toEqual([
      `/artifact-links/${LINK_ID}`,
      `/artifact-links/${SECOND_LINK_ID}`,
    ]);
  });

  it("does not tell the host when the removal fails", async () => {
    const deletes: string[] = [];
    const onLinksChanged = vi.fn();
    render(
      <AppCoreStoryProviders
        apiRoutes={[resolvedRoute(), deleteRoute(deletes, 500)]}
      >
        {scope({ onLinksChanged })}
      </AppCoreStoryProviders>
    );
    const remove = await screen.findByTestId(REMOVE_TEST_ID);

    await userEvent.setup().click(remove);

    await waitFor(() => expect(deletes).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByTestId(REMOVE_TEST_ID)).toHaveAttribute(
        "data-pending",
        "no"
      )
    );
    expect(onLinksChanged).not.toHaveBeenCalled();
  });
});
