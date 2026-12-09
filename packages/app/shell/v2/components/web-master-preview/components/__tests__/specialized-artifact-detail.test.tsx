import type * as SessionMock from "@repo/app/agents/components/sessions/web-master-legacy-preview/mock";
import type { SessionRow } from "@repo/app/agents/components/sessions/web-master-legacy-preview/mock";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
  genericArtifactSessionTrace,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  agentContributionTrace,
  agentDetails,
} from "@repo/app/shell/v2/components/web-master-preview/components/agent-artifact-specialization";
import { issueV2Comments } from "@repo/app/shell/v2/components/web-master-preview/components/issue-v2-artifact-specialization";
import {
  prototypeContributionTrace,
  prototypeDetails,
} from "@repo/app/shell/v2/components/web-master-preview/components/prototype-artifact-specialization";
import {
  commentsForKind,
  DocumentArtifactCanvas,
  detailSpecializationForKind,
  presentationForKind,
  SpecializedArtifactCanvas,
} from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-detail";
import { artifactsForKind } from "@repo/app/shell/v2/components/web-master-preview/components/specialized-artifact-fixtures";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionState = vi.hoisted(() => ({
  rows: [] as SessionRow[],
}));

type Listener = () => void;

type FakeEditor = {
  chain: () => ChainStub;
  chainCalls: [string, unknown][];
  emit: (event: string) => void;
  listeners: Map<string, Set<Listener>>;
  off: (event: string, listener: Listener) => void;
  on: (event: string, listener: Listener) => void;
  resetContent: (markdown: string) => void;
  selection: { from: number; to: number };
  selectedText: string;
  state: {
    doc: { textBetween: (from: number, to: number, sep: string) => string };
    selection: { from: number; to: number };
  };
  view: { dom: HTMLElement };
};

type ChainStub = {
  focus: () => ChainStub;
  run: () => void;
  setLink: (attrs: unknown) => ChainStub;
  setTextSelection: (range: unknown) => ChainStub;
};

const editorState = vi.hoisted(() => ({
  editor: null as unknown,
  onChange: null as null | ((value: string) => void),
  pasteMarkdown: null as null | ((markdown: string) => void),
  toolbarEditor: undefined as unknown,
  value: "",
}));

vi.mock(
  "@repo/app/agents/components/sessions/web-master-legacy-preview/mock",
  async (importOriginal) => {
    const original = await importOriginal<typeof SessionMock>();
    sessionState.rows.push(...original.sessionRows);
    return { ...original, sessionRows: sessionState.rows };
  }
);

vi.mock("@repo/rich-text", () => ({
  RichTextEditor: (props: {
    onChange: (value: string) => void;
    onEditorReady: (editor: unknown) => void;
    value: string;
  }) => {
    editorState.onChange = props.onChange;
    editorState.value = props.value;
    const { onEditorReady } = props;
    useEffect(() => {
      onEditorReady(editorState.editor);
    }, [onEditorReady]);
    return (
      <div data-testid="rich-text-editor">
        {props.value}
        <a href="#document-comment-9">anchor nine</a>
        <a href="#elsewhere">elsewhere</a>
        <span>plain text</span>
      </div>
    );
  },
}));

vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: (props: {
    editor: unknown;
    onPasteMarkdown: (markdown: string) => void;
  }) => {
    editorState.toolbarEditor = props.editor;
    editorState.pasteMarkdown = props.onPasteMarkdown;
    return <div data-testid="toolbar" />;
  },
}));

function makeArtifact(overrides: Partial<GenericArtifact>): GenericArtifact {
  return {
    activityCount: 0,
    aiSpend: 0,
    collaborators: ["Collab One", "Collab Two"],
    createdAgoDays: 1,
    currentVersion: "7",
    id: "artifact-id",
    kind: ArtifactKind.Issue,
    outcomeScore: 0,
    owner: "Owner Name",
    ownerInitials: "ON",
    project: null,
    relationshipCount: 0,
    repository: null,
    slug: "ART-1",
    status: ArtifactStatus.Active,
    summary: "Artifact summary",
    tags: [],
    timeToReadyMinutes: 0,
    title: "Artifact title",
    updated: "3d ago",
    updatedAgoMinutes: 1,
    ...overrides,
  };
}

function sessionArtifact(id: string): GenericArtifact {
  const found = artifactsForKind("sessions").find(
    (artifact) => artifact.id === id
  );
  if (!found) {
    throw new Error(`missing session fixture ${id}`);
  }
  return found;
}

function bodyText(body: ReactNode): string | null {
  return render(<div>{body}</div>).container.textContent;
}

function createFakeEditor(
  selection: { from: number; to: number },
  selectedText: string
): FakeEditor {
  const listeners = new Map<string, Set<Listener>>();
  const chainCalls: [string, unknown][] = [];
  const dom = document.createElement("div");
  const editor: FakeEditor = {
    chain: () => {
      const stub: ChainStub = {
        focus: () => {
          chainCalls.push(["focus", undefined]);
          return stub;
        },
        run: () => {
          chainCalls.push(["run", undefined]);
        },
        setLink: (attrs) => {
          chainCalls.push(["setLink", attrs]);
          return stub;
        },
        setTextSelection: (range) => {
          chainCalls.push(["setTextSelection", range]);
          return stub;
        },
      };
      return stub;
    },
    chainCalls,
    emit: (event) => {
      for (const listener of listeners.get(event) ?? []) {
        listener();
      }
    },
    listeners,
    off: (event, listener) => {
      listeners.get(event)?.delete(listener);
    },
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(event, set);
    },
    resetContent: vi.fn(),
    selection,
    selectedText,
    state: {
      doc: { textBetween: () => editor.selectedText },
      selection,
    },
    view: { dom },
  };
  return editor;
}

afterEach(() => {
  cleanup();
});

describe("detailSpecializationForKind", () => {
  it("delegates agents and prototypes to their specializations", () => {
    const agent = artifactsForKind("agents")[0] as GenericArtifact;
    expect(detailSpecializationForKind("agents", agent)).toEqual({
      details: agentDetails(agent),
      sessionTrace: agentContributionTrace(agent),
    });
    const prototype = artifactsForKind("prototypes")[0] as GenericArtifact;
    expect(detailSpecializationForKind("prototypes", prototype)).toEqual({
      details: prototypeDetails(prototype),
      sessionTrace: prototypeContributionTrace(prototype),
    });
  });

  it("builds document details with the PRD type for DOC-184 and Product brief otherwise", () => {
    const prd = detailSpecializationForKind(
      "documents",
      makeArtifact({ slug: "DOC-184", status: ArtifactStatus.Approved })
    ).details;
    expect(prd?.additionalRows).toEqual([
      {
        editableValue: "PRD",
        id: "document-type",
        label: "Document type",
        value: "PRD",
      },
      {
        editableValue: "Product and engineering",
        id: "audience",
        label: "Audience",
        value: "Product and engineering",
      },
      {
        editableValue: ArtifactStatus.Approved,
        id: "approval",
        label: "Approval",
        value: ArtifactStatus.Approved,
      },
    ]);
    const brief = detailSpecializationForKind(
      "documents",
      makeArtifact({ slug: "DOC-2" })
    ).details;
    expect(brief?.additionalRows?.[0]?.value).toBe("Product brief");
    expect(brief?.additionalRows?.[0]?.editableValue).toBe("Product brief");
  });

  it("links document details to the issue and branch that specify and implement it", () => {
    const { details } = detailSpecializationForKind(
      "documents",
      makeArtifact({})
    );
    expect(
      details?.linkedArtifacts?.map(({ name, relationship, slug, type }) => [
        name,
        relationship,
        slug,
        type,
      ])
    ).toEqual([
      ["Unified artifact experience", "Specified by", "FEA-2481", "Issue"],
      [
        "prototype/generic-artifacts-web-master",
        "Implemented by",
        "BR-2048",
        "Branch",
      ],
    ]);
  });

  it("builds four document versions with the current one first and superseded ones after", () => {
    const { details } = detailSpecializationForKind(
      "documents",
      makeArtifact({ currentVersion: "7", updated: "3d ago" })
    );
    expect(details?.versions).toEqual([
      { author: "Collab One", id: "7", state: "Current", updated: "3d ago" },
      { author: "Collab Two", id: "3", state: "Superseded", updated: "2w ago" },
      { author: "Collab One", id: "2", state: "Superseded", updated: "3w ago" },
      { author: "Collab Two", id: "1", state: "Superseded", updated: "4w ago" },
    ]);
  });

  it("attributes versions to the owner when the artifact has no collaborators", () => {
    const { details } = detailSpecializationForKind(
      "documents",
      makeArtifact({ collaborators: [] })
    );
    expect(details?.versions?.map((version) => version.author)).toEqual([
      "Owner Name",
      "Owner Name",
      "Owner Name",
      "Owner Name",
    ]);
  });

  it("builds the document activity feed from the owner, first collaborator, and version", () => {
    const { details } = detailSpecializationForKind(
      "documents",
      makeArtifact({ id: "doc-1" })
    );
    const [published, commented] = details?.activity ?? [];
    expect(published).toMatchObject({
      actor: "Owner Name",
      date: "3d ago",
      id: "doc-1-published",
      kind: "event",
      version: "7",
    });
    expect(bodyText(published?.body)).toBe("published document version 7.");
    cleanup();
    expect(commented).toMatchObject({
      actor: "Collab One",
      date: "2d ago",
      id: "doc-1-commented",
      kind: "comment",
      version: "7",
    });
    expect(bodyText(commented?.body)).toBe(
      "commented on the acceptance criteria."
    );
  });

  it("credits the owner for the comment when there are no collaborators", () => {
    const { details } = detailSpecializationForKind(
      "issues",
      makeArtifact({ collaborators: [] })
    );
    expect(details?.activity?.[1]?.actor).toBe("Owner Name");
  });

  it("builds issue details with P0 for FEA-2481, P1 otherwise, and three versions", () => {
    const p0 = detailSpecializationForKind(
      "issues",
      makeArtifact({ slug: "FEA-2481" })
    ).details;
    expect(p0?.additionalRows?.map((row) => [row.id, row.value])).toEqual([
      ["priority", "P0"],
      ["dependencies", "2 linked artifacts"],
    ]);
    expect(p0?.additionalRows?.[0]?.editableValue).toBe("P0");
    const p1 = detailSpecializationForKind(
      "issues",
      makeArtifact({ slug: "FEA-1" })
    ).details;
    expect(p1?.additionalRows?.[0]?.value).toBe("P1");
    expect(p1?.additionalRows?.[0]?.editableValue).toBe("P1");
    expect(p1?.versions?.map((version) => version.id)).toEqual(["7", "2", "1"]);
    expect(bodyText(p1?.activity?.[0]?.body)).toBe(
      "published issue version 7."
    );
  });

  it("links issue details to the defining document and delivering branch", () => {
    const { details } = detailSpecializationForKind("issues", makeArtifact({}));
    expect(
      details?.linkedArtifacts?.map(({ name, relationship, slug, type }) => [
        name,
        relationship,
        slug,
        type,
      ])
    ).toEqual([
      ["Artifact interaction principles", "Defined by", "DOC-184", "Document"],
      ["Generic artifact implementation", "Delivered by", "BR-2048", "Branch"],
    ]);
  });

  it("scopes contribution traces to the first three sessions with kind-specific titles and prompts", () => {
    const artifact = makeArtifact({
      currentVersion: "5",
      id: "art-9",
      title: "Spec",
    });
    const documentTrace = detailSpecializationForKind(
      "documents",
      artifact
    ).sessionTrace;
    expect(documentTrace.sessions).toHaveLength(3);
    expect(
      documentTrace.sessions.map(({ id, prompt, title }) => ({
        id,
        prompt,
        title,
      }))
    ).toEqual([
      {
        id: "art-9-document-contribution-1",
        prompt: "Create the first reviewable version of this document.",
        title: "Draft Spec",
      },
      {
        id: "art-9-document-contribution-2",
        prompt: "Apply comments that changed this document's content.",
        title: "Address document review comments",
      },
      {
        id: "art-9-document-contribution-3",
        prompt: "Validate and publish the current document version.",
        title: "Publish 5",
      },
    ]);
    expect(documentTrace.wallClock).toBe(genericArtifactSessionTrace.wallClock);
    const issueTrace = detailSpecializationForKind("issues", artifact);
    expect(issueTrace.sessionTrace.sessions[0]?.id).toBe(
      "art-9-issue-contribution-1"
    );
  });

  it("strips activity, versions, and the version controls for issues-v2", () => {
    const artifact = makeArtifact({ id: "art-v2" });
    const { details, sessionTrace } = detailSpecializationForKind(
      "issues-v2",
      artifact
    );
    expect(details?.activity).toBeUndefined();
    expect(details?.versions).toBeUndefined();
    expect(details?.fields).toEqual({ currentVersion: false });
    expect(details?.sections).toEqual({
      activity: false,
      versionHistory: false,
    });
    expect(details?.additionalRows?.map((row) => row.id)).toEqual([
      "priority",
      "dependencies",
    ]);
    expect(sessionTrace.sessions[0]?.id).toBe("art-v2-issue-contribution-1");
  });
});

describe("detailSpecializationForKind for sessions", () => {
  const template = sessionState.rows[0] as SessionRow;
  let originalRows: SessionRow[] = [];

  function useRows(rows: SessionRow[]) {
    originalRows = sessionState.rows.splice(0, sessionState.rows.length);
    sessionState.rows.push(...rows);
  }

  afterEach(() => {
    if (originalRows.length > 0) {
      sessionState.rows.splice(0, sessionState.rows.length, ...originalRows);
      originalRows = [];
    }
  });

  function syntheticRow(overrides: Partial<SessionRow>): SessionRow {
    return { ...template, id: "ses_synthetic", ...overrides };
  }

  it("lists session facts, costs, and the working directory", () => {
    const artifact = sessionArtifact("ses_9f31");
    const { details } = detailSpecializationForKind("sessions", artifact);
    expect(details?.additionalRows).toEqual([
      { id: "harness", label: "Harness", value: "Claude" },
      { id: "model", label: "Model", value: "claude-opus-4-8" },
      { id: "duration", label: "Duration", value: "2h 17m" },
      { id: "api-cost", label: "API cost", value: "$12.48" },
      {
        id: "estimated-subscription-cost",
        label: "Estimated subscription cost",
        value: "$21.35",
      },
      { id: "total-estimated-cost", label: "Est. Total", value: "$33.83" },
      {
        id: "working-directory",
        label: "Working directory",
        value: "~/code/closedloop-ai",
      },
    ]);
    expect(details?.fields).toEqual({ currentVersion: false });
    expect(details?.sections).toEqual({
      customFields: false,
      versionHistory: false,
    });
  });

  it("links the session's issues and numbers its agents from AGT-1", () => {
    const { details } = detailSpecializationForKind(
      "sessions",
      sessionArtifact("ses_9f31")
    );
    expect(
      details?.linkedArtifacts?.map(({ name, relationship, slug, type }) => [
        name,
        relationship,
        slug,
        type,
      ])
    ).toEqual([
      ["Rows-per-page control", "Contributed to", "FEA-4199", "Issue"],
      ["test-engineer", "Used", "AGT-1", "Agent"],
      ["design-engineer", "Used", "AGT-2", "Agent"],
    ]);
  });

  it("records the completion event for the session user", () => {
    const artifact = sessionArtifact("ses_9f31");
    const { details } = detailSpecializationForKind("sessions", artifact);
    const [completed] = details?.activity ?? [];
    expect(completed).toMatchObject({
      actor: "Kerensa Whitlock",
      date: artifact.updated,
      id: "ses_9f31-completed",
      kind: "event",
    });
    expect(bodyText(completed?.body)).toBe("completed this session.");
  });

  it("credits the artifact owner and shows Not recorded when the session has no user or model", () => {
    useRows([syntheticRow({ model: null, user: null })]);
    const artifact = makeArtifact({ id: "ses_synthetic", owner: "Fallback" });
    const { details, sessionTrace } = detailSpecializationForKind(
      "sessions",
      artifact
    );
    expect(details?.additionalRows?.[1]?.value).toBe("Not recorded");
    expect(details?.activity?.[0]?.actor).toBe("Fallback");
    expect(sessionTrace.sessions[0]?.model).toBe("Unknown model");
    expect(sessionTrace.sessions[0]?.contributor).toBe("Fallback");
    expect(sessionTrace.sessions[0]?.contributorInitials).toBe("ON");
  });

  it("returns undefined details and the shared trace for an artifact without a session row", () => {
    const result = detailSpecializationForKind(
      "sessions",
      makeArtifact({ id: "ses_missing" })
    );
    expect(result.details).toBeUndefined();
    expect(result.sessionTrace).toBe(genericArtifactSessionTrace);
  });

  it("builds a single-session trace with a clock window, phases split 18/67/15, and cost shares", () => {
    const artifact = sessionArtifact("ses_9f31");
    const { sessionTrace } = detailSpecializationForKind("sessions", artifact);
    expect(sessionTrace).toMatchObject({
      endAt: "11:27am",
      startAt: "9:10am",
      startDate: "2026-08-11",
      wallClock: "2h 17m",
    });
    expect(sessionTrace.sessions).toHaveLength(1);
    const [session] = sessionTrace.sessions;
    expect(session).toMatchObject({
      contributor: "Kerensa Whitlock",
      contributorInitials: "KW",
      duration: "2h 17m",
      id: "ses_9f31",
      model: "claude-opus-4-8",
      outcome: "inactive after 2h 17m with $33.83 total estimated cost.",
      prompt: artifact.summary,
      startedAt: "9:10am",
      title: artifact.title,
    });
    expect(session?.phases).toEqual([
      {
        color: "info",
        cost: 6.09,
        duration: "24m 39s",
        id: "plan",
        label: "Plan",
      },
      {
        color: "primary",
        cost: 22.67,
        duration: "1h 31m",
        id: "execute",
        label: "Execute",
      },
      {
        color: "success",
        cost: 5.07,
        duration: "20m 33s",
        id: "validate",
        label: "Validate",
      },
    ]);
  });

  it("floors zero-length sessions at one minute for the end clock and phase durations", () => {
    const artifact = sessionArtifact("ses_4a90");
    const { sessionTrace } = detailSpecializationForKind("sessions", artifact);
    expect(sessionTrace.startAt).toBe("9:10am");
    expect(sessionTrace.endAt).toBe("9:11am");
    expect(sessionTrace.wallClock).toBe("0s");
    expect(
      sessionTrace.sessions[0]?.phases.map((phase) => phase.duration)
    ).toEqual(["1m 0s", "1m 0s", "1m 0s"]);
  });

  it("wraps the end clock past midnight and into the afternoon", () => {
    expect(
      detailSpecializationForKind("sessions", sessionArtifact("ses_5e18"))
        .sessionTrace.endAt
    ).toBe("10:57am");
    expect(
      detailSpecializationForKind("sessions", sessionArtifact("ses_7b02"))
        .sessionTrace.endAt
    ).toBe("2:44pm");
  });

  it("renders noon as 12:00pm and midnight as 12:00am", () => {
    useRows([syntheticRow({ durationMs: 170 * 60_000 })]);
    const artifact = makeArtifact({ id: "ses_synthetic" });
    expect(
      detailSpecializationForKind("sessions", artifact).sessionTrace.endAt
    ).toBe("12:00pm");
    sessionState.rows.splice(
      0,
      sessionState.rows.length,
      syntheticRow({ durationMs: 890 * 60_000 })
    );
    expect(
      detailSpecializationForKind("sessions", artifact).sessionTrace.endAt
    ).toBe("12:00am");
  });
});

describe("commentsForKind and presentationForKind", () => {
  it("supplies issue v2 comments only for issues-v2", () => {
    const artifact = makeArtifact({});
    expect(commentsForKind("issues-v2", artifact)).toEqual({
      artifact: issueV2Comments(artifact),
    });
    for (const kind of [
      "documents",
      "issues",
      "agents",
      "prototypes",
      "sessions",
    ] as const) {
      expect(commentsForKind(kind, artifact)).toBeUndefined();
    }
  });

  it("gives prototypes a flush canvas, issues-v2 comment copy, and nothing else", () => {
    expect(presentationForKind("prototypes")).toEqual({
      canvas: { frame: "flush" },
    });
    expect(presentationForKind("issues-v2")).toEqual({
      comments: {
        artifactPlaceholder: "Add an issue comment and @mention someone…",
        artifactTitle: "Issue comments",
      },
    });
    for (const kind of ["documents", "issues", "agents", "sessions"] as const) {
      expect(presentationForKind(kind)).toBeUndefined();
    }
  });
});

describe("SpecializedArtifactCanvas", () => {
  it("shows only the header for issues", () => {
    render(
      <SpecializedArtifactCanvas
        artifact={makeArtifact({ summary: "Issue summary" })}
        kind="issues"
      />
    );
    expect(screen.getByText("issue view")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Artifact title"
    );
    expect(screen.getByText("Issue summary")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(screen.queryByText("Runtime")).toBeNull();
    expect(screen.queryByText("Prototype summary")).toBeNull();
  });

  it("omits the summary paragraph when the summary is empty", () => {
    const view = render(
      <SpecializedArtifactCanvas
        artifact={makeArtifact({ summary: "" })}
        kind="issues"
      />
    );
    expect(view.container.querySelector("p.max-w-3xl")).toBeNull();
  });

  it("renders the agent sections, bullet items, and runtime aside", () => {
    render(
      <SpecializedArtifactCanvas artifact={makeArtifact({})} kind="agents" />
    );
    expect(screen.getByText("agentic component view")).toBeTruthy();
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent)
    ).toEqual(["Agent instructions", "Tools and permissions"]);
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent)
    ).toEqual([
      "Read repository and design-system context.",
      "Run bounded validation and visual review.",
      "Escalate mutations that require additional authority.",
    ]);
    expect(screen.getByText("Runtime")).toBeTruthy();
    expect(screen.getByText("Harness").nextElementSibling?.textContent).toBe(
      "Codex"
    );
    expect(screen.getByText("Model").nextElementSibling?.textContent).toBe(
      "gpt-5.5"
    );
    expect(screen.getByText("Autonomy").nextElementSibling?.textContent).toBe(
      "High"
    );
  });

  it("renders the prototype-style sections for other kinds", () => {
    render(
      <SpecializedArtifactCanvas
        artifact={makeArtifact({})}
        kind="prototypes"
      />
    );
    expect(screen.getByText("prototype view")).toBeTruthy();
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent)
    ).toEqual(["Primary flow", "Component states", "Design notes"]);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Prototype summary")).toBeTruthy();
    expect(screen.getByText("Branch").nextElementSibling?.textContent).toBe(
      "prototype/generic-artifact"
    );
    expect(screen.getByText("Preview").nextElementSibling?.textContent).toBe(
      "Available"
    );
    expect(screen.getByText("Viewport").nextElementSibling?.textContent).toBe(
      "Responsive"
    );
  });
});

describe("DocumentArtifactCanvas", () => {
  const onAddInlineComment = vi.fn();
  const onSelectInlineComment = vi.fn();

  beforeEach(() => {
    onAddInlineComment.mockReset();
    onSelectInlineComment.mockReset();
    editorState.editor = null;
    editorState.onChange = null;
    editorState.pasteMarkdown = null;
    editorState.toolbarEditor = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderCanvas(
    selectionRequest: { commentId: string; nonce: number } | null = null,
    artifact: GenericArtifact = makeArtifact({})
  ) {
    const element = (request: typeof selectionRequest) => (
      <DocumentArtifactCanvas
        artifact={artifact}
        onAddInlineComment={onAddInlineComment}
        onSelectInlineComment={onSelectInlineComment}
        selectionRequest={request}
      />
    );
    const view = render(element(selectionRequest));
    return {
      ...view,
      rerenderWith: (request: typeof selectionRequest) =>
        view.rerender(element(request)),
    };
  }

  function addCommentButton(): HTMLButtonElement {
    return screen.getByRole("button", { name: "Add comment" });
  }

  it("seeds the editor with the artifact title, summary, and requirements outline", () => {
    renderCanvas(null, makeArtifact({ summary: "Sum", title: "Doc Title" }));
    expect(
      editorState.value.startsWith("# Doc Title\n\nSum\n\n## Problem")
    ).toBe(true);
    expect(editorState.value).toContain(
      "Doc Title remains the artifact-specific canvas while the shared shell supplies navigation, collaboration, and lifecycle behavior."
    );
    expect(editorState.value).toContain("## Goals and non-goals");
    expect(editorState.value.endsWith("without duplicating metadata.")).toBe(
      true
    );
  });

  it("feeds edited markdown back into the editor value", () => {
    renderCanvas();
    act(() => {
      editorState.onChange?.("# Edited");
    });
    expect(editorState.value).toBe("# Edited");
  });

  it("disables Add comment without an editor", () => {
    renderCanvas();
    expect(addCommentButton().disabled).toBe(true);
    expect(editorState.toolbarEditor).toBeNull();
  });

  it("disables Add comment while the selection is collapsed", () => {
    editorState.editor = createFakeEditor({ from: 3, to: 3 }, "");
    renderCanvas();
    expect(addCommentButton().disabled).toBe(true);
  });

  it("enables Add comment when the selection spans text and follows selectionUpdate", () => {
    const editor = createFakeEditor({ from: 2, to: 6 }, "text");
    editorState.editor = editor;
    renderCanvas();
    expect(addCommentButton().disabled).toBe(false);
    editor.selection.from = 4;
    editor.selection.to = 4;
    act(() => {
      editor.emit("selectionUpdate");
    });
    expect(addCommentButton().disabled).toBe(true);
  });

  it("unsubscribes the selection listener on unmount", () => {
    const editor = createFakeEditor({ from: 1, to: 2 }, "a");
    editorState.editor = editor;
    const view = renderCanvas();
    expect(editor.listeners.get("selectionUpdate")?.size).toBe(1);
    view.unmount();
    expect(editor.listeners.get("selectionUpdate")?.size).toBe(0);
  });

  it("links the selected text with a comment anchor and reports it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_700_000_000_000));
    const editor = createFakeEditor({ from: 2, to: 9 }, "  Selected text  ");
    editorState.editor = editor;
    renderCanvas();
    fireEvent.click(addCommentButton());
    expect(editor.chainCalls).toEqual([
      ["focus", undefined],
      ["setTextSelection", { from: 2, to: 9 }],
      [
        "setLink",
        {
          href: "#document-comment-1700000000000",
          rel: "comment",
          target: "_self",
        },
      ],
      ["run", undefined],
    ]);
    expect(onAddInlineComment).toHaveBeenCalledTimes(1);
    expect(onAddInlineComment).toHaveBeenCalledWith({
      anchorPreview: "Selected text",
      commentId: "document-comment-1700000000000",
    });
  });

  it("does nothing when the selection collapsed after the button was enabled", () => {
    const editor = createFakeEditor({ from: 2, to: 9 }, "Selected");
    editorState.editor = editor;
    renderCanvas();
    editor.selection.to = 2;
    fireEvent.click(addCommentButton());
    expect(editor.chainCalls).toEqual([]);
    expect(onAddInlineComment).not.toHaveBeenCalled();
  });

  it("does nothing when the selected range contains only whitespace", () => {
    const editor = createFakeEditor({ from: 2, to: 9 }, "   ");
    editorState.editor = editor;
    renderCanvas();
    fireEvent.click(addCommentButton());
    expect(editor.chainCalls).toEqual([]);
    expect(onAddInlineComment).not.toHaveBeenCalled();
  });

  it("replaces the editor content when markdown is pasted through the toolbar", () => {
    const editor = createFakeEditor({ from: 1, to: 1 }, "");
    editorState.editor = editor;
    renderCanvas();
    editorState.pasteMarkdown?.("# Pasted");
    expect(editor.resetContent).toHaveBeenCalledWith("# Pasted");
    expect(editorState.toolbarEditor).toBe(editor);
  });

  it("ignores pasted markdown while no editor is ready", () => {
    renderCanvas();
    const pasteMarkdown = editorState.pasteMarkdown;
    expect(pasteMarkdown).toBeTypeOf("function");
    expect(() => pasteMarkdown?.("# Pasted")).not.toThrow();
  });

  it("reports a clicked comment anchor and prevents navigation", () => {
    renderCanvas();
    const notPrevented = fireEvent.click(screen.getByText("anchor nine"));
    expect(notPrevented).toBe(false);
    expect(onSelectInlineComment).toHaveBeenCalledWith("document-comment-9");
  });

  it("ignores clicks on other links and plain text", () => {
    renderCanvas();
    const linkResult = fireEvent.click(screen.getByText("elsewhere"));
    const textResult = fireEvent.click(screen.getByText("plain text"));
    expect(linkResult).toBe(true);
    expect(textResult).toBe(true);
    expect(onSelectInlineComment).not.toHaveBeenCalled();
  });

  it("ignores click events whose target is not an element", () => {
    renderCanvas();
    const textNode = screen.getByText("plain text").firstChild as Text;
    fireEvent.click(textNode);
    expect(onSelectInlineComment).not.toHaveBeenCalled();
  });

  describe("selection requests", () => {
    function addAnchors(editor: FakeEditor) {
      const first = document.createElement("a");
      first.setAttribute("rel", "comment");
      first.setAttribute("href", "#c-1");
      first.setAttribute("data-scroll-highlight", "true");
      const second = document.createElement("a");
      second.setAttribute("rel", "comment");
      second.setAttribute("href", "#c-2");
      first.scrollIntoView = vi.fn();
      second.scrollIntoView = vi.fn();
      editor.view.dom.append(first, second);
      return { first, second };
    }

    it("highlights and scrolls to the requested anchor while clearing others", () => {
      const editor = createFakeEditor({ from: 1, to: 1 }, "");
      editorState.editor = editor;
      const { first, second } = addAnchors(editor);
      renderCanvas({ commentId: "c-2", nonce: 1 });
      expect(first.hasAttribute("data-scroll-highlight")).toBe(false);
      expect(second.getAttribute("data-scroll-highlight")).toBe("true");
      expect(second.scrollIntoView).toHaveBeenCalledWith({
        behavior: "smooth",
        block: "center",
      });
      expect(first.scrollIntoView).not.toHaveBeenCalled();
    });

    it("clears existing highlights even when no anchor matches the request", () => {
      const editor = createFakeEditor({ from: 1, to: 1 }, "");
      editorState.editor = editor;
      const { first, second } = addAnchors(editor);
      renderCanvas({ commentId: "missing", nonce: 1 });
      expect(first.hasAttribute("data-scroll-highlight")).toBe(false);
      expect(second.hasAttribute("data-scroll-highlight")).toBe(false);
      expect(second.scrollIntoView).not.toHaveBeenCalled();
    });

    it("leaves highlights alone without a selection request", () => {
      const editor = createFakeEditor({ from: 1, to: 1 }, "");
      editorState.editor = editor;
      const { first } = addAnchors(editor);
      renderCanvas(null);
      expect(first.getAttribute("data-scroll-highlight")).toBe("true");
    });

    it("re-runs when a new request arrives", () => {
      const editor = createFakeEditor({ from: 1, to: 1 }, "");
      editorState.editor = editor;
      const { first, second } = addAnchors(editor);
      const view = renderCanvas({ commentId: "c-2", nonce: 1 });
      view.rerenderWith({ commentId: "c-1", nonce: 2 });
      expect(first.getAttribute("data-scroll-highlight")).toBe("true");
      expect(second.hasAttribute("data-scroll-highlight")).toBe(false);
    });
  });
});
