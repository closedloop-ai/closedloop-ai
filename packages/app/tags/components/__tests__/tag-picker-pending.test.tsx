import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  type Tag,
  TagColor,
  TagEntityType,
  type TagSummary,
} from "@repo/api/src/types/tag";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { documentKeys } from "../../../documents/hooks/document-keys";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { createDeferred } from "../../../shared/test-fixtures/deferred";
import { createTestQueryClient } from "../../../shared/test-utils";
import { tagKeys } from "../../hooks/use-tags";
import { EntityTagsCell } from "../entity-tags-cell";
import { TagPicker } from "../tag-picker";

const tags: Tag[] = [
  { id: "first", name: "First", color: TagColor.Blue },
  { id: "second", name: "Second", color: TagColor.Red },
].map((tag) => ({
  ...tag,
  organizationId: "org",
  createdById: "user",
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
}));
const editLabel = "Edit tags for Issue";

afterEach(cleanup);

describe("ISS-13628 tag mutation feedback", () => {
  it.each([false, true])(
    "holds pending through the write and row refresh (injected client: %s)",
    async (injected) => {
      const fixture = setup({ injected });
      const trigger = screen.getByRole("button", { name: editLabel });
      const chipRun = trigger.querySelector("div");
      if (!chipRun) {
        throw new Error("Expected the trigger chip run");
      }
      vi.spyOn(chipRun, "getBoundingClientRect").mockReturnValue({
        width: 80,
        height: 20,
      } as DOMRect);
      fireEvent.click(trigger);
      const first = await screen.findByRole("button", {
        name: tags[0].name,
      });
      const second = screen.getByRole("button", {
        name: tags[1].name,
      });
      expect(screen.getByText("Applied")).toBeVisible();
      expect(screen.getByText("All tags")).toBeVisible();
      const firstGroup = first.parentElement;
      const secondGroup = second.parentElement;
      fireEvent.click(first);
      await waitFor(() => expect(fixture.remove).toHaveBeenCalledTimes(1));
      expect(first).toHaveAttribute("aria-busy", "true");
      expect(first).toHaveAttribute("aria-pressed", "true");
      expect(first).toBeDisabled();
      fireEvent.click(first);
      expect(fixture.remove).toHaveBeenCalledTimes(1);
      expect(second).toBeEnabled();
      await act(async () => fixture.write.resolve());
      await waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(1));
      expect(first).toHaveAttribute("aria-busy", "true");
      expect(first).toHaveAttribute("aria-pressed", "true");
      expect(first).toBeDisabled();
      await act(async () => fixture.refresh.resolve());
      await waitFor(() =>
        expect(first).toHaveAttribute("aria-pressed", "false")
      );
      expect(first).toBeEnabled();
      expect(first.parentElement).toBe(firstGroup);
      expect(second.parentElement).toBe(secondGroup);
      expect(screen.getByRole("button", { name: tags[0].name })).toBe(first);
      expect(trigger).not.toHaveTextContent(tags[0].name);
      expect(chipRun).toHaveStyle({ minWidth: "80px", minHeight: "20px" });
      expect(screen.getByText("Applied")).toBeVisible();
      expect(screen.getByText("All tags")).toBeVisible();
      fireEvent.click(first);
      await waitFor(() => expect(fixture.apply).toHaveBeenCalledTimes(1));
      expect(fixture.apply.mock.calls[0][0]).toMatchObject({
        tagId: tags[0].id,
      });
    }
  );

  it("omits group headings when no tags were applied on open", async () => {
    render(
      <AppCoreStoryProviders
        apiRoutes={[{ method: "GET", path: "/tags", respond: () => tags }]}
        queryData={[[tagKeys.list({}), tags]]}
      >
        <TagPicker
          appliedTags={[]}
          entityId="issue"
          entityType={TagEntityType.Artifact}
        />
      </AppCoreStoryProviders>
    );

    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    await screen.findByRole("button", { name: tags[0].name });
    expect(screen.queryByText("Applied")).not.toBeInTheDocument();
    expect(screen.queryByText("All tags")).not.toBeInTheDocument();
  });

  it("tracks concurrent removals independently and keeps search stable", async () => {
    const fixture = setup({ bothApplied: true });
    fireEvent.click(screen.getByRole("button", { name: editLabel }));
    const first = await screen.findByRole("button", { name: tags[0].name });
    const second = screen.getByRole("button", { name: tags[1].name });
    fireEvent.click(first);
    fireEvent.click(second);
    await waitFor(() => expect(fixture.remove).toHaveBeenCalledTimes(2));
    expect(first).toBeDisabled();
    expect(second).toBeDisabled();
    const search = screen.getByRole("textbox", { name: "Search tags" });
    fireEvent.change(search, { target: { value: tags[0].name } });
    await act(async () => fixture.write.resolve());
    await waitFor(() => expect(fixture.read).toHaveBeenCalled());
    expect(first).toHaveAttribute("aria-busy", "true");
    await act(async () => fixture.refresh.resolve());
    await waitFor(() => expect(first).toBeEnabled());
    expect(search).toHaveValue(tags[0].name);
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("button", { name: tags[1].name })).toBeEnabled();
  });

  it("preserves the confirmed tag and enables retry after a rejected write", async () => {
    const fixture = setup({ failure: true });
    fireEvent.click(screen.getByRole("button", { name: editLabel }));
    const first = await screen.findByRole("button", {
      name: tags[0].name,
    });
    fireEvent.click(first);
    await waitFor(() => expect(fixture.remove).toHaveBeenCalledTimes(1));
    expect(first).toHaveAttribute("aria-busy", "true");
    await act(async () => fixture.write.resolve());
    await waitFor(() => expect(first).toBeEnabled());
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(fixture.read).not.toHaveBeenCalled();
    fireEvent.click(first);
    await waitFor(() => expect(fixture.remove).toHaveBeenCalledTimes(2));
  });

  it("ignores a repeated enabled chip press before the first write settles", async () => {
    const write = createDeferred<void>();
    const remove = vi.fn(async () => {
      await write.promise;
      return {};
    });
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          { method: "GET", path: "/tags", respond: () => tags },
          { method: "DELETE", path: "/entity-tags", respond: remove },
        ]}
      >
        <TagPicker
          appliedTags={[tags[0]]}
          entityId="issue"
          entityType={TagEntityType.Artifact}
        />
      </AppCoreStoryProviders>
    );
    const removeButton = screen.getByRole("button", {
      name: `Remove ${tags[0].name}`,
    });
    expect(removeButton).toBeEnabled();
    fireEvent.click(removeButton);
    fireEvent.click(removeButton);
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    expect(removeButton).toBeEnabled();
    await act(async () => write.resolve());
  });
});

function setup({
  injected = false,
  failure = false,
  bothApplied = false,
} = {}) {
  const write = createDeferred<void>();
  const refresh = createDeferred<void>();
  const initialTags = bothApplied ? tags : [tags[0]];
  let savedTags: TagSummary[] = initialTags;
  const remove = vi.fn(async () => {
    await write.promise;
    if (!failure) {
      savedTags = [];
    }
    return {};
  });
  const apply = vi.fn(async (_body: unknown) => ({ applied: true }));
  const read = vi.fn(async () => {
    await refresh.promise;
    return savedTags;
  });
  const queryClient = injected ? createTestQueryClient() : undefined;
  render(
    <AppCoreStoryProviders
      apiRoutes={[
        { method: "GET", path: "/tags", respond: () => tags },
        {
          method: "DELETE",
          path: "/entity-tags",
          respond: remove,
          status: failure ? 500 : 200,
        },
        {
          method: "POST",
          path: "/entity-tags",
          respond: ({ body }) => apply(body),
        },
      ]}
      queryData={[[tagKeys.list({}), tags]]}
    >
      <Row initialTags={initialTags} queryClient={queryClient} read={read} />
    </AppCoreStoryProviders>
  );
  return { write, refresh, remove, apply, read };
}

function Row({
  initialTags,
  queryClient,
  read,
}: {
  initialTags: TagSummary[];
  queryClient?: QueryClient;
  read: () => Promise<TagSummary[]>;
}) {
  const { data } = useQuery(
    {
      queryKey: documentKeys.detail("issue"),
      queryFn: read,
      initialData: initialTags,
      staleTime: Number.POSITIVE_INFINITY,
    },
    queryClient
  );
  return (
    <EntityTagsCell
      canApply
      canRemove
      editLabel={editLabel}
      entityId="issue"
      entityType={TagEntityType.Artifact}
      queryClient={queryClient}
      surface={ArtifactStatusEditSurface.InlineCell}
      tags={data}
    />
  );
}
