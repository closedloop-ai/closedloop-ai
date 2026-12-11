import { ISSUE_CREATE_FAILURE_MESSAGE } from "@repo/app/issues/lib/issue-create-failure";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  API_NO_RESPONSE_STATUS,
  API_TIMEOUT_ERROR_CODE,
} from "@repo/app/shared/api/api-timeout";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock("@repo/app/documents/hooks/use-documents", async () => {
  const actual = await vi.importActual(
    "@repo/app/documents/hooks/use-documents"
  );
  return {
    ...actual,
    useCreateDocument: () => ({ isPending: false, mutate: mocks.mutate }),
  };
});

import { IssueCreationDialog } from "../issue-creation-dialog";
import {
  IssueCreationOutcome,
  issueCreationRoutes,
} from "../issue-creation-story-fixtures";

vi.mock("@repo/rich-text", async () => ({
  RichTextEditor: (
    await import("@repo/app/shared/test-fixtures/rich-text-editor-stub")
  ).RichTextEditorStub,
}));

const FLOW = { timeout: 30_000 };
const RAW_ERROR = 'relation "document" violates constraint';
const TIMEOUT_TITLE = "We stopped waiting";
const TIMEOUT_REMEDIATION = /refresh to see whether it completed/i;

function rejectCreateWith(error: Error) {
  mocks.mutate.mockImplementation(
    (_input: unknown, options?: { onError?: (cause: Error) => void }) => {
      options?.onError?.(error);
    }
  );
}

async function submit() {
  const navigation = createMemoryNavigation({ orgSlug: "org-test" });
  render(
    <AppCoreStoryProviders
      apiRoutes={issueCreationRoutes(IssueCreationOutcome.Succeed)}
      navigationAdapter={navigation.adapter}
    >
      <IssueCreationDialog
        initialDraft={{
          projectId: "project-platform",
          teamId: "team-platform",
        }}
        onOpenChange={vi.fn()}
        open
      />
    </AppCoreStoryProviders>
  );
  const user = userEvent.setup();
  await user.type(
    screen.getByRole("textbox", { name: "Issue title" }),
    "Lane add"
  );
  await user.click(screen.getByRole("button", { name: "Create issue" }));
}

describe("IssueCreationDialog rejection account", FLOW, () => {
  afterEach(() => {
    mocks.mutate.mockReset();
  });

  it("shows the issue create's own sentence, not the raw error, for a rejection", async () => {
    rejectCreateWith(new Error(RAW_ERROR));
    await submit();
    expect(
      await screen.findByText(ISSUE_CREATE_FAILURE_MESSAGE)
    ).toBeInTheDocument();
    expect(screen.queryByText(RAW_ERROR)).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toHaveAttribute(
      "aria-disabled",
      "false"
    );
  });

  it("shows the canonical timeout account, which says to refresh first, for a client timeout", async () => {
    rejectCreateWith(
      new ApiError(
        "The request timed out",
        API_NO_RESPONSE_STATUS,
        API_TIMEOUT_ERROR_CODE
      )
    );
    await submit();
    expect(await screen.findByText(TIMEOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(TIMEOUT_REMEDIATION)).toBeInTheDocument();
    expect(screen.queryByText(ISSUE_CREATE_FAILURE_MESSAGE)).toBeNull();
  });
});
