import { LinkType } from "@repo/api/src/types/artifact";
import {
  type CreateDocumentInput,
  type Document,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import {
  ISSUE_CREATION_CREATED,
  IssueCreationOutcome,
  issueCreationRoutes,
} from "@repo/app/issues/components/issue-creation/issue-creation-story-fixtures";
import { ISSUE_LINK_FAILURE_MESSAGE } from "@repo/app/issues/lib/issue-create-failure";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { toast } from "@repo/design-system/components/ui/sonner";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { useIssueCreate } from "../use-issue-create";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const INPUT: CreateDocumentInput = {
  content: "",
  projectId: "project-documents-issues",
  status: IssueStatus.Backlog,
  title: "Lane add",
  type: DocumentType.Feature,
};

type Captured = { creates: unknown[]; links: unknown[] };

const linkBodySchema = z.object({ sourceId: z.string(), targetId: z.string() });

function renderIssueCreate({
  outcome = IssueCreationOutcome.Succeed,
  linksFail = false,
  createdIds,
  answerLink,
}: {
  outcome?: IssueCreationOutcome;
  linksFail?: boolean;
  createdIds?: readonly string[];
  answerLink?: (body: unknown) => unknown;
} = {}) {
  const captured: Captured = { creates: [], links: [] };
  const routes = issueCreationRoutes(outcome).map((route): FixtureRoute => {
    if (route.method === "POST" && route.path === "/documents") {
      return {
        ...route,
        respond: (context) => {
          captured.creates.push(context.body);
          const id = createdIds?.[captured.creates.length - 1];
          return id
            ? { ...ISSUE_CREATION_CREATED, id }
            : route.respond(context);
        },
      };
    }
    if (route.method === "POST" && route.path === "/artifact-links") {
      return {
        ...route,
        ...(linksFail ? { status: 500 } : {}),
        respond: (context) => {
          captured.links.push(context.body);
          return answerLink ? answerLink(context.body) : route.respond(context);
        },
      };
    }
    return route;
  });
  const navigation = createMemoryNavigation({ orgSlug: "org-test" });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders
      apiRoutes={routes}
      navigationAdapter={navigation.adapter}
    >
      {children}
    </AppCoreStoryProviders>
  );
  const hook = renderHook(() => useIssueCreate(), { wrapper });
  return { captured, hook, navigation };
}

afterEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
});

describe("useIssueCreate (ISS-6146 review: the one Issue create path)", () => {
  it("creates the issue, then links each artifact to it, then hands it over", async () => {
    const { captured, hook } = renderIssueCreate();
    const onCreated = vi.fn();
    act(() => {
      hook.result.current.create(INPUT, ["doc-a", "doc-b"], {
        onCreated,
        onError: vi.fn(),
      });
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(captured.creates).toEqual([INPUT]);
    expect(captured.links).toEqual([
      {
        linkType: LinkType.Produces,
        sourceId: "doc-a",
        targetId: ISSUE_CREATION_CREATED.id,
      },
      {
        linkType: LinkType.Produces,
        sourceId: "doc-b",
        targetId: ISSUE_CREATION_CREATED.id,
      },
    ]);
    expect(onCreated.mock.calls[0]?.[0]).toMatchObject({
      id: ISSUE_CREATION_CREATED.id,
    });
  });

  it("links to the created issue from its only toast when several relationships fail", async () => {
    const { hook } = renderIssueCreate({ linksFail: true });
    const onCreated = vi.fn((issue: Document, relationshipsSaved: boolean) => {
      hook.result.current.announceCreated(issue, relationshipsSaved);
    });
    act(() => {
      hook.result.current.create(INPUT, ["doc-a", "doc-b", "doc-c"], {
        onCreated,
        onError: vi.fn(),
      });
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledTimes(1);
    const warning = vi.mocked(toast.error).mock.calls[0]?.[0];
    if (!isValidElement(warning)) {
      throw new Error("Expected the relationship warning to render a link");
    }
    render(warning);
    expect(
      screen.getByRole("link", { name: ISSUE_LINK_FAILURE_MESSAGE })
    ).toHaveAttribute(
      "href",
      `/org-test/documents/${ISSUE_CREATION_CREATED.slug}`
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says a link failure once for EACH of two issues created through one hook (ISS-11741)", async () => {
    const { captured, hook } = renderIssueCreate({
      createdIds: ["issue-first", "issue-second"],
      linksFail: true,
    });
    const onCreated = vi.fn();
    act(() => {
      hook.result.current.create(INPUT, ["doc-a", "doc-b"], {
        onCreated,
        onError: vi.fn(),
      });
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));

    act(() => {
      hook.result.current.create(INPUT, ["doc-a", "doc-b"], {
        onCreated,
        onError: vi.fn(),
      });
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));

    expect(captured.links).toHaveLength(4);
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(
      onCreated.mock.calls.map(([, relationshipsSaved]) => relationshipsSaved)
    ).toEqual([false, false]);
  });

  it("adds no second summary when an earlier issue's link fails after a second issue was created with every link saved (ISS-11741)", async () => {
    let failLate: (reason: Error) => void = () => undefined;
    const late = new Promise<never>((_resolve, reject) => {
      failLate = reject;
    });
    const { hook } = renderIssueCreate({
      answerLink: (body) => {
        const link = linkBodySchema.parse(body);
        if (link.targetId === "issue-second") {
          return { id: "link-saved" };
        }
        if (link.sourceId === "doc-a") {
          return late;
        }
        return Promise.reject(new Error("link refused"));
      },
      createdIds: ["issue-first", "issue-second"],
    });
    const onFirstCreated = vi.fn();
    act(() => {
      hook.result.current.create(INPUT, ["doc-a", "doc-b"], {
        onCreated: onFirstCreated,
        onError: vi.fn(),
      });
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));

    const onSecondCreated = vi.fn();
    act(() => {
      hook.result.current.create(INPUT, ["doc-a"], {
        onCreated: onSecondCreated,
        onError: vi.fn(),
      });
    });
    await waitFor(() => expect(onSecondCreated).toHaveBeenCalledTimes(1));

    failLate(new Error("late link refused"));
    await waitFor(() => expect(hook.result.current.isSubmitting).toBe(false));

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(onFirstCreated).toHaveBeenCalledWith(
      expect.objectContaining({ id: "issue-first" }),
      false
    );
    expect(onSecondCreated).toHaveBeenCalledWith(
      expect.objectContaining({ id: "issue-second" }),
      true
    );
  });

  it("reports a rejected create to onError and never calls onCreated", async () => {
    const { captured, hook } = renderIssueCreate({
      outcome: IssueCreationOutcome.Fail,
    });
    const onCreated = vi.fn();
    const onError = vi.fn();
    act(() => {
      hook.result.current.create(INPUT, ["doc-a"], { onCreated, onError });
    });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onCreated).not.toHaveBeenCalled();
    expect(captured.links).toEqual([]);
  });

  it("hands the created issue to the launch's onSuccess instead of showing the toast", () => {
    const { hook, navigation } = renderIssueCreate();
    const issue: Document = ISSUE_CREATION_CREATED;
    const onSuccess = vi.fn();
    const before = navigation.getCurrentHref();
    act(() => hook.result.current.announceCreated(issue, true, onSuccess));
    expect(onSuccess).toHaveBeenCalledWith(issue);
    expect(navigation.getCurrentHref()).toBe(before);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
