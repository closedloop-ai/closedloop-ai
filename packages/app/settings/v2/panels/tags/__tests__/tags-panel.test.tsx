import {
  SettingsActorRole,
  SettingsActorRoleStatus,
} from "@repo/api/src/types/settings-actor-role";
import { projectSettingsViewModel } from "@repo/api/src/types/settings-view-model";
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../../shared/api/api-error";
import { makeQueryClient } from "../../../../../shared/query/query-client";
import { settingsViewModelKeys } from "../../../hooks/use-settings-view-model";
import { buildTagFixture } from "../../../test-fixtures/governance-panel-fixtures";
import { TagsPanel } from "../tags-panel";

type Responder = () => Promise<unknown>;

const responders = new Map<string, Responder>();

const mockApiClient = {
  delete: vi.fn(),
  get: vi.fn((path: string) => {
    const responder = responders.get(path);
    if (responder === undefined) {
      return Promise.reject(new Error(`unstubbed GET ${path}`));
    }
    return responder();
  }),
  patch: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
};

vi.mock("../../../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

const toastCalls: { kind: string; message: string }[] = [];

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: (message: string) => toastCalls.push({ kind: "error", message }),
    success: (message: string) => toastCalls.push({ kind: "success", message }),
  },
}));

const TAG = buildTagFixture();

const REFUSED_WRITE_TEXT =
  "You aren't allowed to make that change. Nothing was changed.";
const ADMIN_REQUIRED_TEXT =
  "That change needs an organization admin. Nothing was changed.";
const DELETE_CONFIRMATION_RE = /remove the tag "Customer request"/;
const COLOR_PICKER_RE = /^Color:/;

function renderPanel() {
  const queryClient = makeQueryClient({ gcTime: 0 });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { ...render(<TagsPanel />, { wrapper }), queryClient };
}

function panelState(): string | null {
  const node = document.querySelector("[data-settings-panel-data-state]");
  return node?.getAttribute("data-settings-panel-data-state") ?? null;
}

beforeEach(() => {
  vi.clearAllMocks();
  toastCalls.length = 0;
  responders.clear();
  responders.set("/settings/view-model", () =>
    Promise.resolve(
      projectSettingsViewModel({
        resolution: {
          role: SettingsActorRole.Member,
          status: SettingsActorRoleStatus.Resolved,
        },
        staleSessionRole: false,
      })
    )
  );
});

describe("TagsPanel read states", () => {
  it("renders a FAILED read as failed, never as an empty tag list", async () => {
    responders.set("/tags", () => Promise.reject(new ApiError("boom", 500)));

    renderPanel();

    await waitFor(() => expect(panelState()).toBe("failed"));
    expect(screen.queryByText("No tags yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("keeps loading, empty, refused and undecided apart", async () => {
    responders.set("/tags", () => new Promise(() => undefined));
    const loading = renderPanel();
    await waitFor(() => expect(panelState()).toBe("loading"));
    loading.unmount();

    responders.set("/tags", () => Promise.resolve([]));
    const empty = renderPanel();
    await waitFor(() => expect(panelState()).toBe("empty"));
    expect(screen.getByText("No tags yet")).toBeInTheDocument();
    empty.unmount();

    responders.set("/tags", () => Promise.reject(new ApiError("denied", 403)));
    const forbidden = renderPanel();
    await waitFor(() => expect(panelState()).toBe("forbidden"));
    forbidden.unmount();

    responders.set("/tags", () =>
      Promise.reject(new ApiError("role unresolved", 503))
    );
    renderPanel();
    await waitFor(() => expect(panelState()).toBe("unavailable"));
  });
});

describe("TagsPanel first tag", () => {
  it("opens the create row from the EMPTY state, not just from a populated list", async () => {
    const user = userEvent.setup();
    responders.set("/tags", () => Promise.resolve([]));

    renderPanel();

    await user.click(await screen.findByRole("button", { name: "Create tag" }));

    expect(
      await screen.findByRole("textbox", { name: "New tag name" })
    ).toBeInTheDocument();
  });
});

describe("TagsPanel write authorization", () => {
  it("offers no inline editor when the capability read FAILED", async () => {
    responders.set("/settings/view-model", () =>
      Promise.reject(new ApiError("boom", 500))
    );
    responders.set("/tags", () => Promise.resolve([TAG]));

    renderPanel();

    expect((await screen.findAllByText(TAG.name)).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: TAG.name })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: COLOR_PICKER_RE })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open actions menu" })
    ).not.toBeInTheDocument();
  });
});

describe("TagsPanel write outcomes", () => {
  it("reports a refused rename and leaves the old name standing", async () => {
    const user = userEvent.setup();
    responders.set("/tags", () => Promise.resolve([TAG]));
    mockApiClient.patch.mockRejectedValue(new ApiError("denied", 403));

    renderPanel();

    await user.click(await screen.findByRole("button", { name: TAG.name }));
    const input = screen.getByRole("textbox", { name: "Rename tag" });
    await user.clear(input);
    await user.type(input, "Renamed{Enter}");

    expect(await screen.findByText(REFUSED_WRITE_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(ADMIN_REQUIRED_TEXT)).not.toBeInTheDocument();
    expect(toastCalls).toEqual([]);
    expect(mockApiClient.patch).toHaveBeenCalledWith(`/tags/${TAG.id}`, {
      name: "Renamed",
    });
    expect(screen.getByRole("button", { name: TAG.name })).toBeInTheDocument();
  });

  it("stays silent about a rename that never left the client", async () => {
    const user = userEvent.setup();
    responders.set("/tags", () => Promise.resolve([TAG]));

    renderPanel();

    await user.click(await screen.findByRole("button", { name: TAG.name }));
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(screen.getByRole("button", { name: TAG.name })).toBeInTheDocument()
    );
    expect(mockApiClient.patch).not.toHaveBeenCalled();
    expect(screen.queryByText(REFUSED_WRITE_TEXT)).not.toBeInTheDocument();
  });

  it("confirms before deleting, and reports a refused delete without losing the row", async () => {
    const user = userEvent.setup();
    responders.set("/tags", () => Promise.resolve([TAG]));
    mockApiClient.delete.mockRejectedValue(new ApiError("denied", 403));

    renderPanel();

    await user.click(
      await screen.findByRole("button", { name: "Open actions menu" })
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Delete tag" })
    );

    expect(await screen.findByText(DELETE_CONFIRMATION_RE)).toBeInTheDocument();
    expect(mockApiClient.delete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(mockApiClient.delete).toHaveBeenCalledWith(`/tags/${TAG.id}`);
    expect(await screen.findByText(REFUSED_WRITE_TEXT)).toBeInTheDocument();
    expect((await screen.findAllByText(TAG.name)).length).toBeGreaterThan(0);
    expect(toastCalls).toEqual([]);
  });

  it("does not fire a second create when Enter is pressed twice", async () => {
    const user = userEvent.setup();
    responders.set("/tags", () => Promise.resolve([]));
    mockApiClient.post.mockReturnValue(new Promise(() => undefined));

    renderPanel();

    await user.click(await screen.findByRole("button", { name: "Create tag" }));
    const input = await screen.findByRole("textbox", { name: "New tag name" });
    await user.type(input, "Beta{Enter}");
    await user.keyboard("{Enter}");

    expect(mockApiClient.post).toHaveBeenCalledTimes(1);
  });

  it("takes the open create row away when the grant is lost mid-flow", async () => {
    const user = userEvent.setup();
    responders.set("/tags", () => Promise.resolve([TAG]));

    const { queryClient } = renderPanel();

    await user.click(await screen.findByRole("button", { name: "Create tag" }));
    expect(
      await screen.findByRole("textbox", { name: "New tag name" })
    ).toBeInTheDocument();

    responders.set("/settings/view-model", () =>
      Promise.reject(new ApiError("boom", 500))
    );
    await queryClient.refetchQueries({
      queryKey: settingsViewModelKeys.viewModel(),
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "New tag name" })
      ).not.toBeInTheDocument()
    );
  });
});
