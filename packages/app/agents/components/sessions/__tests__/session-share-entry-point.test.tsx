import { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { withProviders } from "../../detail/__tests__/agent-session-detail-view.test-helpers";
import { createAgentSessionDetailFixture } from "../../detail/agent-session-detail-fixtures";
import { AgentSessionShellView } from "../../detail/agent-session-shell-view";
import {
  resolveSessionShareAvailability,
  SessionShareAvailability,
  SessionShareEntryPoint,
  type SessionShareEntryPointCopy,
} from "../session-share-entry-point";

const COPY: SessionShareEntryPointCopy = {
  triggerLabel: "share trigger",
  sheet: {
    title: "title",
    description: "description",
    previewHeading: "preview heading",
    audienceHeading: "audience heading",
    audienceLabel: {
      [ShareAudience.OnlyMe]: "only-me label",
      [ShareAudience.Organization]: "organization label",
    },
    visibilityStatement: {
      [ShareAudience.OnlyMe]: "only-me visibility",
      [ShareAudience.Organization]: "organization visibility",
    },
    confirmLabel: "confirm",
    cancelLabel: "cancel",
  },
};

const PREVIEW = [{ id: "a", label: "row a" }] as const;

function renderEntryPoint(
  availability: SessionShareAvailability = SessionShareAvailability.Available,
  copy: SessionShareEntryPointCopy = COPY
) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const utils = render(
    <SessionShareEntryPoint
      availability={availability}
      copy={copy}
      onCancel={onCancel}
      onConfirm={onConfirm}
      previewItems={PREVIEW}
    />
  );
  return { ...utils, onCancel, onConfirm };
}

function trigger() {
  return screen.getByRole("button", { name: "share trigger" });
}

describe("resolveSessionShareAvailability (ISS-12534 AC-002)", () => {
  it("offers the share only for a local-only session", () => {
    expect(
      resolveSessionShareAvailability({
        policyUploadsSession: false,
        uploadState: SessionUploadState.LocalOnly,
      })
    ).toBe(SessionShareAvailability.Available);
  });

  it.each([
    SessionUploadState.Uploading,
    SessionUploadState.Shared,
    SessionUploadState.Failed,
  ])("treats %s as already shared", (uploadState) => {
    expect(
      resolveSessionShareAvailability({
        policyUploadsSession: false,
        uploadState,
      })
    ).toBe(SessionShareAvailability.AlreadyShared);
  });

  it("lets the policy win whatever the upload state", () => {
    for (const uploadState of Object.values(SessionUploadState)) {
      expect(
        resolveSessionShareAvailability({
          policyUploadsSession: true,
          uploadState,
        })
      ).toBe(SessionShareAvailability.PolicyUploads);
    }
  });
});

describe("SessionShareEntryPoint (ISS-12534)", () => {
  it("opens the share review sheet (AC-003)", async () => {
    renderEntryPoint();
    expect(
      screen.queryByTestId("session-share-review-sheet")
    ).not.toBeInTheDocument();
    fireEvent.click(trigger());
    expect(
      await screen.findByTestId("session-share-review-sheet")
    ).toBeInTheDocument();
    expect(screen.getByText("row a")).toBeInTheDocument();
  });

  it("reports the audience confirmed on the sheet and closes it", async () => {
    const { onConfirm, onCancel } = renderEntryPoint();
    fireEvent.click(trigger());
    fireEvent.click(
      await screen.findByRole("radio", { name: "organization label" })
    );
    fireEvent.click(screen.getByRole("button", { name: "confirm" }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      ShareAudience.Organization
    );
    expect(onCancel).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByTestId("session-share-review-sheet")
      ).not.toBeInTheDocument()
    );
  });

  it("reports a cancel without confirming", async () => {
    const { onConfirm, onCancel } = renderEntryPoint();
    fireEvent.click(trigger());
    fireEvent.click(await screen.findByRole("button", { name: "cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does not reopen the review when availability leaves and comes back", async () => {
    const { rerender } = renderEntryPoint();
    fireEvent.click(trigger());
    expect(
      await screen.findByTestId("session-share-review-sheet")
    ).toBeInTheDocument();
    const props = { copy: COPY, onConfirm: vi.fn(), previewItems: PREVIEW };
    rerender(
      <SessionShareEntryPoint
        {...props}
        availability={SessionShareAvailability.PolicyUploads}
      />
    );
    await waitFor(() =>
      expect(
        screen.queryByTestId("session-share-review-sheet")
      ).not.toBeInTheDocument()
    );
    rerender(
      <SessionShareEntryPoint
        {...props}
        availability={SessionShareAvailability.Available}
      />
    );
    expect(trigger()).toBeInTheDocument();
    expect(
      screen.queryByTestId("session-share-review-sheet")
    ).not.toBeInTheDocument();
  });

  it("returns focus to the host's note when a confirm removes the trigger", async () => {
    function Host() {
      const [availability, setAvailability] =
        useState<SessionShareAvailability>(SessionShareAvailability.Available);
      return (
        <SessionShareEntryPoint
          availability={availability}
          copy={{
            ...COPY,
            unavailableNote: {
              [SessionShareAvailability.AlreadyShared]: "shared note",
            },
          }}
          onConfirm={() =>
            setAvailability(SessionShareAvailability.AlreadyShared)
          }
          previewItems={PREVIEW}
        />
      );
    }
    render(<Host />);
    fireEvent.click(trigger());
    fireEvent.click(
      await screen.findByRole("radio", { name: "organization label" })
    );
    fireEvent.click(screen.getByRole("button", { name: "confirm" }));
    const note = await screen.findByTestId("session-share-entry-point-note");
    await waitFor(() => expect(note).toHaveFocus());
  });

  it.each([
    SessionShareAvailability.AlreadyShared,
    SessionShareAvailability.PolicyUploads,
  ])(
    "is hidden when %s and the host gives no note (AC-002)",
    (availability) => {
      const { container } = renderEntryPoint(availability);
      expect(
        screen.queryByTestId("session-share-entry-point")
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("session-share-entry-point-note")
      ).not.toBeInTheDocument();
      expect(container).toBeEmptyDOMElement();
    }
  );

  it.each([
    [SessionShareAvailability.AlreadyShared, "shared note"],
    [SessionShareAvailability.PolicyUploads, "policy note"],
  ] as const)(
    "is explained when %s and the host gives a note (AC-002)",
    (availability, note) => {
      renderEntryPoint(availability, {
        ...COPY,
        unavailableNote: {
          [SessionShareAvailability.AlreadyShared]: "shared note",
          [SessionShareAvailability.PolicyUploads]: "policy note",
        },
      });
      expect(
        screen.queryByTestId("session-share-entry-point")
      ).not.toBeInTheDocument();
      const shown = screen.getByTestId("session-share-entry-point-note");
      expect(shown).toHaveTextContent(note);
      expect(shown).toHaveAttribute("data-availability", availability);
    }
  );

  it("sits in the session detail title row through titleActions (AC-001)", async () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture()}
          titleActions={
            <SessionShareEntryPoint
              availability={SessionShareAvailability.Available}
              copy={COPY}
              onConfirm={vi.fn()}
              previewItems={PREVIEW}
            />
          }
        />
      )
    );
    expect(
      screen.getByRole("heading", { level: 1 }).closest("header")
    ).toContainElement(trigger());
    fireEvent.click(trigger());
    expect(
      await screen.findByTestId("session-share-review-sheet")
    ).toBeInTheDocument();
  });
});
