import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  type ComponentVersion,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DiscardDraftConfirmCopy } from "../../../../documents/components/discard-draft-confirm-dialog";
import { VERSION_PUBLISHED_TOAST } from "../../../../documents/lib/version-publish-copy";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { FixtureRequestContext } from "../../../../shared/storybook/fixture-fetch";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { AgentDetail } from "../agent-detail";
import { FORKED_FROM_LABEL } from "../agent-detail-definition-panel";

const toastMocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: toastMocks,
}));

const SLUG = "subagent::reviewer";
const CURRENT_TEXT = "Installed reviewer body.";
const OLDER_TEXT = "Older reviewer body.";
const FORK_HASH = "f0f0f0f0f0f0f0f0";
const PUBLISH = { name: "Publish" } as const;
const DISCARD = { name: DiscardDraftConfirmCopy.confirm } as const;
const CURRENT_OPTION_RE = /^Current · #aaaaaaa/;
const OLDER_OPTION_RE = /^Rev 1 · #bbbbbbb/;
const FORKED_FROM_CURRENT = `${FORKED_FROM_LABEL} Current · #aaaaaaa`;
const FORKED_FROM_OLDER = `${FORKED_FROM_LABEL} Rev 1 · #bbbbbbb`;
const FORKED_FROM_PREFIX_RE = new RegExp(`^${FORKED_FROM_LABEL} `);

function revision(
  hash: string,
  content: string,
  isCurrent: boolean,
  forkedFromHash?: string
): ComponentVersion {
  return {
    hash,
    source: "acme/repo",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent,
    content,
    ...(forkedFromHash ? { forkedFromHash } : {}),
  };
}

function makeDetail(versions: ComponentVersion[]): AgentComponentDetail {
  return {
    id: "uuid-detail-edit",
    slug: SLUG,
    name: "Reviewer",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 1,
    sessions: 1,
    locPerDollar: 1,
    trend: [1],
    collaborators: ["bob"],
    computeTargetIds: ["target-1"],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    properties: { path: "/agents/reviewer.md", format: "md" },
    prompt: CURRENT_TEXT,
    versions,
    resolvedState: ComponentResolvedState.Resolved,
    sessionsTab: [],
    sessionsTabTruncated: false,
    branchesTab: [],
    branchesTabTruncated: false,
    provenance: [],
    usageSessions: [],
    locDelta: null,
    successRate: null,
    successDelta: null,
    tokenEfficiencyDelta: null,
    efficiencyTrend: [],
    mergedPrs: null,
  };
}

function setup({
  hold,
  initialVersions,
}: {
  hold?: Promise<void>;
  initialVersions?: ComponentVersion[];
} = {}) {
  let versions = initialVersions ?? [
    revision("aaaaaaaa11111111", CURRENT_TEXT, true),
    revision("bbbbbbbb22222222", OLDER_TEXT, false),
  ];
  const requests: FixtureRequestContext[] = [];
  const dataSource: AgentComponentsDataSource = {
    scope: "test-definition-editing",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in these tests")),
    detail: () => Promise.resolve(makeDetail(versions)),
  };
  const respond = async (context: FixtureRequestContext) => {
    requests.push(context);
    await hold;
    const body = context.body as { content: string; forkedFromHash: string };
    versions = [
      revision(FORK_HASH, body.content, false, body.forkedFromHash),
      ...versions,
    ];
    return { hash: FORK_HASH };
  };
  render(
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "POST",
          path: `/agent-components/${encodeURIComponent(SLUG)}/versions`,
          respond,
        },
      ]}
      enabledFlags={[]}
    >
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        <AgentDetail backHref="/acme/agents" slug={SLUG} />
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
  return { requests };
}

async function definitionEditor() {
  return await screen.findByRole("textbox", { name: "Definition" });
}

beforeEach(() => {
  toastMocks.success.mockReset();
});

describe("AgentDetail Definition editing", () => {
  it("opens the viewed revision editable, with Publish and Discard off until the text changes", async () => {
    setup();
    const editor = await definitionEditor();

    expect(editor).toHaveValue(CURRENT_TEXT);
    expect(screen.getByRole("button", PUBLISH)).toBeDisabled();
    expect(screen.getByRole("button", DISCARD)).toBeDisabled();

    await userEvent.type(editor, " Edited.");

    expect(screen.getByRole("button", PUBLISH)).toBeEnabled();
    expect(screen.getByRole("button", DISCARD)).toBeEnabled();
  });

  it("adds no surface-only revision actions when no slot is passed, as on web", async () => {
    setup();
    await definitionEditor();
    const header = screen.getByRole("heading", {
      name: "Definition",
    }).parentElement;
    if (!header) {
      throw new Error("the Definition header row is missing");
    }

    expect(
      within(header)
        .getAllByRole("button")
        .map((button) => button.textContent)
    ).toEqual([DISCARD.name, PUBLISH.name]);
  });

  it("Discard changes returns the draft to the revision's text", async () => {
    setup();
    const editor = await definitionEditor();
    await userEvent.type(editor, " Edited.");

    await userEvent.click(screen.getByRole("button", DISCARD));

    expect(editor).toHaveValue(CURRENT_TEXT);
    expect(screen.getByRole("button", PUBLISH)).toBeDisabled();
  });

  it("publishes the draft forked from the viewed revision, then selects the new revision as Rev N while Current stays installed", async () => {
    const { requests } = setup();
    const editor = await definitionEditor();
    await userEvent.type(editor, " Edited.");

    await userEvent.click(screen.getByRole("button", PUBLISH));

    await waitFor(() =>
      expect(screen.getByRole("combobox").textContent).toContain(
        `Rev 3 · #${FORK_HASH.slice(0, 7)}`
      )
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toEqual({
      content: `${CURRENT_TEXT} Edited.`,
      forkedFromHash: "aaaaaaaa11111111",
    });
    expect(await definitionEditor()).toHaveValue(`${CURRENT_TEXT} Edited.`);
    expect(screen.getByRole("button", PUBLISH)).toBeDisabled();
    expect(toastMocks.success).toHaveBeenCalledWith(VERSION_PUBLISHED_TOAST);
    expect(screen.getByText(FORKED_FROM_CURRENT)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("combobox"));
    expect(
      await screen.findByRole("option", { name: CURRENT_OPTION_RE })
    ).toBeInTheDocument();
  });

  it("forks from whichever revision is being viewed", async () => {
    const { requests } = setup();
    await definitionEditor();
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.click(
      await screen.findByRole("option", { name: OLDER_OPTION_RE })
    );
    const editor = await definitionEditor();
    expect(editor).toHaveValue(OLDER_TEXT);

    await userEvent.type(editor, "!");
    await userEvent.click(screen.getByRole("button", PUBLISH));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]?.body).toEqual({
      content: `${OLDER_TEXT}!`,
      forkedFromHash: "bbbbbbbb22222222",
    });
    expect(await screen.findByText(FORKED_FROM_OLDER)).toBeInTheDocument();
  });

  it("keeps Publish off for a blank draft", async () => {
    setup();
    const editor = await definitionEditor();

    await userEvent.clear(editor);
    expect(screen.getByRole("button", PUBLISH)).toBeDisabled();

    await userEvent.type(editor, "   ");
    expect(screen.getByRole("button", PUBLISH)).toBeDisabled();
    expect(screen.getByRole("button", DISCARD)).toBeEnabled();
  });

  it("holds the draft read-only while Publish is in flight, so no later keystroke is dropped unsaved", async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { requests } = setup({ hold });
    const editor = await definitionEditor();
    await userEvent.type(editor, " Edited.");

    await userEvent.click(screen.getByRole("button", PUBLISH));
    await waitFor(() => expect(requests).toHaveLength(1));

    expect(editor).toHaveAttribute("readonly");
    await userEvent.type(editor, " Lost?");
    expect(editor).toHaveValue(`${CURRENT_TEXT} Edited.`);

    release();
    await waitFor(() =>
      expect(toastMocks.success).toHaveBeenCalledWith(VERSION_PUBLISHED_TOAST)
    );
    expect(await definitionEditor()).not.toHaveAttribute("readonly");
  });

  it("shows no lineage on an observed revision", async () => {
    setup();
    await definitionEditor();

    expect(screen.queryByText(FORKED_FROM_PREFIX_RE)).toBeNull();
  });

  it("opens a single stored revision editable", async () => {
    setup({
      initialVersions: [revision("aaaaaaaa11111111", CURRENT_TEXT, true)],
    });

    expect(await definitionEditor()).toHaveValue(CURRENT_TEXT);
  });

  it("shows a captured body with no stored revision read-only, since there is no revision to fork", async () => {
    setup({ initialVersions: [] });

    expect(await screen.findByText(CURRENT_TEXT)).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Definition" })).toBeNull();
    expect(screen.queryByRole("button", PUBLISH)).toBeNull();
  });
});
