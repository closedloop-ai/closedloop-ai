import type { Tag, TagSummary } from "@repo/api/src/types/tag";
import { TagColor, TagEntityType } from "@repo/api/src/types/tag";
import { TAG_CREATE_COLOR_FLAG_KEY } from "@repo/api/src/types/tag-create-color-flag";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../shared/storybook/fixture-fetch";
import { createDeferred } from "../../../shared/test-fixtures/deferred";
import { tagKeys } from "../../hooks/use-tags";
import { BULK_REMOVE_TAG_ACTION_LABEL } from "../../lib/bulk-tag-labels";
import { TagPicker } from "../tag-picker";

const CREATE_TAG_PATTERN = /Create/i;
const PICK_A_COLOR_PATTERN = /Pick a color for/i;

const ORG_TAGS: Tag[] = [
  {
    id: "t1",
    organizationId: "org-1",
    name: "backend",
    color: TagColor.Blue,
    createdById: "user-1",
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  },
  {
    id: "t2",
    organizationId: "org-1",
    name: "urgent",
    color: TagColor.Red,
    createdById: "user-1",
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  },
];

const NO_APPLIED_TAGS: TagSummary[] = [];

const defaultProps = {
  entityType: TagEntityType.Artifact,
  entityId: "doc-1",
  appliedTags: NO_APPLIED_TAGS,
};

function renderPicker(
  props: Partial<Parameters<typeof TagPicker>[0]> = {},
  harness: {
    apiRoutes?: FixtureRoute[];
    enabledFlags?: readonly string[];
  } = {}
) {
  return render(
    <AppCoreStoryProviders
      apiRoutes={harness.apiRoutes}
      enabledFlags={harness.enabledFlags}
      queryData={[[tagKeys.list({}), ORG_TAGS]]}
    >
      <TagPicker {...defaultProps} {...props} />
    </AppCoreStoryProviders>
  );
}

const CREATED_TAG: Tag = {
  id: "t3",
  organizationId: "org-1",
  name: "brandnew",
  color: TagColor.Teal,
  createdById: "user-1",
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
};

const patchedColors: string[] = [];

const appliedEntityIds: string[] = [];

const CREATE_TAG_ROUTES: FixtureRoute[] = [
  { method: "GET", path: "/tags", respond: () => ORG_TAGS },
  { method: "POST", path: "/tags", respond: () => CREATED_TAG },
  {
    method: "PATCH",
    path: "/tags/*",
    respond: ({ body }) => {
      const input = (body ?? {}) as { color?: string };
      if (input.color) {
        patchedColors.push(input.color);
      }
      return { ...CREATED_TAG, color: input.color ?? CREATED_TAG.color };
    },
  },
  {
    method: "POST",
    path: "/entity-tags",
    respond: ({ body }) => {
      const input = (body ?? {}) as { entityId?: string };
      if (input.entityId) {
        appliedEntityIds.push(input.entityId);
      }
      return { applied: true };
    },
  },
];

async function typeNewTagName() {
  fireEvent.click(screen.getByText("Add tag"));
  const input = await screen.findByPlaceholderText("Search tags...");
  fireEvent.change(input, { target: { value: "brandnew" } });
  return input;
}

const SEARCH_PLACEHOLDER = "Search tags...";
const COLOR_WRITE_FAILED_PATTERN = /didn’t save/i;
const SELECTED_SWATCH_CLASS = "ring-offset-1";
const CHECK_ICON = ".lucide-check";
const REMOVE_ICON = ".lucide-x";
const SPINNER_ICON = ".lucide-loader-circle";
const EDIT_TRIGGER = "edit tags";

function heldCreateRoutes(): {
  routes: FixtureRoute[];
  release: () => void;
} {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release,
    routes: CREATE_TAG_ROUTES.map((route) =>
      route.method === "POST" && route.path === "/tags"
        ? {
            ...route,
            respond: async () => {
              await held;
              return CREATED_TAG;
            },
          }
        : route
    ),
  };
}

describe("TagPicker", () => {
  afterEach(() => {
    cleanup();
    patchedColors.length = 0;
    appliedEntityIds.length = 0;
  });

  describe("trigger prop", () => {
    it("renders the custom trigger element when trigger prop is provided", () => {
      renderPicker({
        trigger: <button type="button">custom trigger</button>,
      });

      expect(screen.getByText("custom trigger")).toBeInTheDocument();
    });

    it("does not render the default 'Add tag' button when a custom trigger is provided", () => {
      renderPicker({
        trigger: <button type="button">custom trigger</button>,
      });

      expect(screen.queryByText("Add tag")).not.toBeInTheDocument();
    });

    it("renders the default 'Add tag' button when no trigger prop is provided", () => {
      renderPicker();

      expect(screen.getByText("Add tag")).toBeInTheDocument();
    });
  });

  describe("Enter key behavior", () => {
    it("shows an Enter key hint on the create-option button", async () => {
      renderPicker();
      fireEvent.click(screen.getByText("Add tag"));

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.change(input, { target: { value: "brandnew" } });

      expect(screen.getByText("Enter")).toBeInTheDocument();
    });

    it("applies an existing tag when Enter is pressed with an exact name match", async () => {
      renderPicker();
      fireEvent.click(screen.getByText("Add tag"));

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.change(input, { target: { value: "backend" } });
      fireEvent.keyDown(input, { key: "Enter" });

      await waitFor(() => {
        expect(input).toHaveValue("");
      });
    });

    it("creates a new tag when Enter is pressed with non-matching text", async () => {
      renderPicker();
      fireEvent.click(screen.getByText("Add tag"));

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.change(input, { target: { value: "brandnew" } });
      fireEvent.keyDown(input, { key: "Enter" });

      await waitFor(() => {
        expect(input).toHaveValue("");
      });
    });

    it("does nothing when Enter is pressed with non-matching text and showCreate is false", async () => {
      renderPicker({ showCreate: false });
      fireEvent.click(screen.getByText("Add tag"));

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.change(input, { target: { value: "brandnew" } });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(input).toHaveValue("brandnew");
    });

    it("does nothing when Enter is pressed with empty search text", async () => {
      renderPicker();
      fireEvent.click(screen.getByText("Add tag"));

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.keyDown(input, { key: "Enter" });

      expect(input).toHaveValue("");
    });
  });

  describe("showCreate prop", () => {
    it("hides the create-tag option when showCreate={false} and search text is entered", async () => {
      renderPicker({ showCreate: false });

      fireEvent.click(screen.getByText("Add tag"));

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.change(input, { target: { value: "newtagname" } });

      expect(screen.queryByText(CREATE_TAG_PATTERN)).not.toBeInTheDocument();
    });

    it("shows the create-tag option when showCreate is true (default) and search does not match any existing tag", async () => {
      renderPicker({ showCreate: true });

      fireEvent.click(screen.getByText("Add tag"));

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.change(input, { target: { value: "brandnew" } });

      await waitFor(() => {
        expect(screen.getByText(CREATE_TAG_PATTERN)).toBeInTheDocument();
      });
    });

    it("does not show the create-tag option when search text exactly matches an existing tag name", async () => {
      renderPicker({ showCreate: true });

      fireEvent.click(screen.getByText("Add tag"));

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.change(input, { target: { value: "backend" } });

      expect(screen.queryByText(CREATE_TAG_PATTERN)).not.toBeInTheDocument();
    });
  });

  describe("independent mutation permissions", () => {
    it("allows applying without exposing removal", async () => {
      renderPicker({
        appliedTags: [ORG_TAGS[0]],
        canApply: true,
        canRemove: false,
        trigger: <button type="button">edit tags</button>,
      });
      fireEvent.click(screen.getByText("edit tags"));

      expect(
        await screen.findByRole("button", { name: "backend" })
      ).toBeDisabled();
      expect(screen.getByRole("button", { name: "urgent" })).toBeEnabled();
    });

    it("allows removing without exposing apply or create actions", async () => {
      renderPicker({
        appliedTags: [ORG_TAGS[0]],
        canApply: false,
        canRemove: true,
        trigger: <button type="button">edit tags</button>,
      });
      fireEvent.click(screen.getByText("edit tags"));

      expect(
        await screen.findByRole("button", { name: "backend" })
      ).toBeEnabled();
      expect(
        screen.queryByRole("button", { name: "urgent" })
      ).not.toBeInTheDocument();
    });
  });

  describe("ISS-14003 remove cue on applied rows", () => {
    it("marks a removable applied row with the X and the Remove Tag description", async () => {
      await openPicker({ appliedTags: [ORG_TAGS[0]] });

      const applied = screen.getByRole("button", { name: ORG_TAGS[0].name });
      expect(applied).toHaveAttribute("aria-pressed", "true");
      expect(applied).toHaveAccessibleDescription(BULK_REMOVE_TAG_ACTION_LABEL);
      expect(applied.querySelector(REMOVE_ICON)).not.toBeNull();
      expect(applied.querySelector(CHECK_ICON)).toBeNull();

      const available = screen.getByRole("button", { name: ORG_TAGS[1].name });
      expect(available).toHaveAttribute("aria-pressed", "false");
      expect(available).not.toHaveAttribute("aria-describedby");
      expect(available.querySelector(REMOVE_ICON)).toBeNull();
      expect(available.querySelector(CHECK_ICON)).toBeNull();
    });

    it("keeps the check and no description on an applied row that cannot remove", async () => {
      await openPicker({ appliedTags: [ORG_TAGS[0]], canRemove: false });

      const applied = screen.getByRole("button", { name: ORG_TAGS[0].name });
      expect(applied).toBeDisabled();
      expect(applied.querySelector(CHECK_ICON)).not.toBeNull();
      expect(applied.querySelector(REMOVE_ICON)).toBeNull();
      expect(applied).not.toHaveAttribute("aria-describedby");
      expect(
        screen.queryByText(BULK_REMOVE_TAG_ACTION_LABEL)
      ).not.toBeInTheDocument();
    });

    it.each([
      ["Enter", "{Enter}"],
      ["Space", " "],
    ])("removes only that tag, once, on %s", async (_key, keys) => {
      const removedTagIds: (string | null)[] = [];
      const user = userEvent.setup();
      await openPicker({ appliedTags: ORG_TAGS }, [
        {
          method: "DELETE",
          path: "/entity-tags",
          respond: ({ searchParams }) => {
            removedTagIds.push(searchParams.get("tagId"));
            return {};
          },
        },
      ]);

      const row = screen.getByRole("button", { name: ORG_TAGS[0].name });
      row.focus();
      await user.keyboard(keys);

      await waitFor(() => expect(removedTagIds).toHaveLength(1));
      await waitFor(() => expect(row).toHaveAttribute("aria-busy", "false"));
      expect(removedTagIds).toEqual([ORG_TAGS[0].id]);
    });

    it("shows the spinner instead of the cue while the removal is in flight", async () => {
      const write = createDeferred<void>();
      await openPicker({ appliedTags: [ORG_TAGS[0]] }, [
        {
          method: "DELETE",
          path: "/entity-tags",
          respond: async () => {
            await write.promise;
            return {};
          },
        },
      ]);

      const row = screen.getByRole("button", { name: ORG_TAGS[0].name });
      fireEvent.click(row);
      await waitFor(() => expect(row).toHaveAttribute("aria-busy", "true"));
      expect(row.querySelector(SPINNER_ICON)).not.toBeNull();
      expect(row.querySelector(REMOVE_ICON)).toBeNull();
      expect(row.querySelector(CHECK_ICON)).toBeNull();
      expect(row).toHaveAccessibleDescription("");
      await act(async () => write.resolve());
      await waitFor(() => expect(row).toHaveAttribute("aria-busy", "false"));
    });
  });

  describe("search state reset on close", () => {
    it("clears the search input when the popover is closed and reopened", async () => {
      renderPicker();

      const defaultTriggerButton = screen.getByText("Add tag");
      fireEvent.click(defaultTriggerButton);

      const input = await screen.findByPlaceholderText("Search tags...");
      fireEvent.change(input, { target: { value: "some search" } });
      expect(input).toHaveValue("some search");

      fireEvent.keyDown(input, { key: "Escape" });

      await waitFor(() => {
        expect(
          screen.queryByPlaceholderText("Search tags...")
        ).not.toBeInTheDocument();
      });

      fireEvent.click(screen.getByText("Add tag"));

      const reopenedInput =
        await screen.findByPlaceholderText("Search tags...");
      expect(reopenedInput).toHaveValue("");
    });
  });

  describe("create-then-pick-colour step (TAG_CREATE_COLOR_FLAG_KEY)", () => {
    it("offers the canonical swatch grid for the tag it just created when the flag is on", async () => {
      renderPicker(
        {},
        {
          apiRoutes: CREATE_TAG_ROUTES,
          enabledFlags: [TAG_CREATE_COLOR_FLAG_KEY],
        }
      );
      const input = await typeNewTagName();
      fireEvent.keyDown(input, { key: "Enter" });

      expect(await screen.findByText(PICK_A_COLOR_PATTERN)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: TagColor.Violet })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: TagColor.Teal })
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: TagColor.Violet }));
      await waitFor(() => {
        expect(patchedColors).toEqual([TagColor.Violet]);
      });
      expect(screen.queryByText(PICK_A_COLOR_PATTERN)).not.toBeInTheDocument();
    });

    it("closes on the created tag with no colour step when the flag is off", async () => {
      renderPicker({}, { apiRoutes: CREATE_TAG_ROUTES });
      const input = await typeNewTagName();
      fireEvent.keyDown(input, { key: "Enter" });

      await waitFor(() => {
        expect(input).toHaveValue("");
      });
      expect(screen.queryByText(PICK_A_COLOR_PATTERN)).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: TagColor.Violet })
      ).not.toBeInTheDocument();
    });

    it("does not resurrect the step for a create the user closed the popover on", async () => {
      const { routes, release } = heldCreateRoutes();
      renderPicker(
        {},
        { apiRoutes: routes, enabledFlags: [TAG_CREATE_COLOR_FLAG_KEY] }
      );
      const input = await typeNewTagName();
      fireEvent.keyDown(input, { key: "Enter" });

      fireEvent.keyDown(input, { key: "Escape" });
      await waitFor(() => {
        expect(
          screen.queryByPlaceholderText(SEARCH_PLACEHOLDER)
        ).not.toBeInTheDocument();
      });
      release();

      await waitFor(() => {
        expect(appliedEntityIds).toContain(defaultProps.entityId);
      });

      fireEvent.click(screen.getByText("Add tag"));
      expect(
        await screen.findByPlaceholderText(SEARCH_PLACEHOLDER)
      ).toBeInTheDocument();
      expect(screen.queryByText(PICK_A_COLOR_PATTERN)).not.toBeInTheDocument();
    });

    it("keeps the step, and the colour, when the write fails — and the retry lands", async () => {
      const patchRoute = CREATE_TAG_ROUTES.find(
        (route) => route.method === "PATCH"
      ) as FixtureRoute;
      const routes = CREATE_TAG_ROUTES.map((route) =>
        route === patchRoute ? { ...route, status: 500 } : route
      );
      const failingPatch = routes.find(
        (route) => route.method === "PATCH"
      ) as FixtureRoute;

      renderPicker(
        {},
        { apiRoutes: routes, enabledFlags: [TAG_CREATE_COLOR_FLAG_KEY] }
      );
      const input = await typeNewTagName();
      fireEvent.keyDown(input, { key: "Enter" });
      expect(await screen.findByText(PICK_A_COLOR_PATTERN)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: TagColor.Violet }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        COLOR_WRITE_FAILED_PATTERN
      );
      expect(screen.getByText(PICK_A_COLOR_PATTERN)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: TagColor.Violet })).toHaveClass(
        SELECTED_SWATCH_CLASS
      );
      expect(
        screen.getByRole("button", { name: TagColor.Teal })
      ).not.toHaveClass(SELECTED_SWATCH_CLASS);

      failingPatch.status = 200;
      fireEvent.click(screen.getByRole("button", { name: TagColor.Violet }));

      await waitFor(() => {
        expect(
          screen.queryByText(PICK_A_COLOR_PATTERN)
        ).not.toBeInTheDocument();
      });
      expect(patchedColors).toEqual([TagColor.Violet, TagColor.Violet]);
    });

    it("does not carry one tag's failed write onto the next tag's step", async () => {
      const routes = CREATE_TAG_ROUTES.map((route) =>
        route.method === "PATCH" ? { ...route, status: 500 } : route
      );
      renderPicker(
        {},
        { apiRoutes: routes, enabledFlags: [TAG_CREATE_COLOR_FLAG_KEY] }
      );
      const input = await typeNewTagName();
      fireEvent.keyDown(input, { key: "Enter" });
      expect(await screen.findByText(PICK_A_COLOR_PATTERN)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: TagColor.Violet }));
      expect(await screen.findByRole("alert")).toBeInTheDocument();

      fireEvent.keyDown(screen.getByRole("button", { name: TagColor.Violet }), {
        key: "Escape",
      });
      await waitFor(() => {
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });
      const reopened = await (async () => {
        fireEvent.click(screen.getByText("Add tag"));
        const next = await screen.findByPlaceholderText(SEARCH_PLACEHOLDER);
        fireEvent.change(next, { target: { value: "brandnew" } });
        return next;
      })();
      fireEvent.keyDown(reopened, { key: "Enter" });

      expect(await screen.findByText(PICK_A_COLOR_PATTERN)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("drops the step when the same picker is handed a different entity", async () => {
      const view = render(
        <AppCoreStoryProviders
          apiRoutes={CREATE_TAG_ROUTES}
          enabledFlags={[TAG_CREATE_COLOR_FLAG_KEY]}
          queryData={[[tagKeys.list({}), ORG_TAGS]]}
        >
          <TagPicker {...defaultProps} />
        </AppCoreStoryProviders>
      );
      const input = await typeNewTagName();
      fireEvent.keyDown(input, { key: "Enter" });
      expect(await screen.findByText(PICK_A_COLOR_PATTERN)).toBeInTheDocument();

      view.rerender(
        <AppCoreStoryProviders
          apiRoutes={CREATE_TAG_ROUTES}
          enabledFlags={[TAG_CREATE_COLOR_FLAG_KEY]}
          queryData={[[tagKeys.list({}), ORG_TAGS]]}
        >
          <TagPicker {...defaultProps} entityId="doc-2" />
        </AppCoreStoryProviders>
      );

      await waitFor(() => {
        expect(
          screen.queryByText(PICK_A_COLOR_PATTERN)
        ).not.toBeInTheDocument();
      });
      expect(
        screen.getByPlaceholderText(SEARCH_PLACEHOLDER)
      ).toBeInTheDocument();
    });
  });
});

async function openPicker(
  props: Partial<Parameters<typeof TagPicker>[0]>,
  writeRoutes: FixtureRoute[] = []
) {
  renderPicker(
    { ...props, trigger: <button type="button">{EDIT_TRIGGER}</button> },
    {
      apiRoutes: [
        { method: "GET", path: "/tags", respond: () => ORG_TAGS },
        ...writeRoutes,
      ],
    }
  );
  fireEvent.click(screen.getByText(EDIT_TRIGGER));
  await screen.findByRole("button", { name: ORG_TAGS[0].name });
}
