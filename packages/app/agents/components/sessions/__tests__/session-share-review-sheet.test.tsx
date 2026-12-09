import { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SHARE_AUDIENCE,
  SessionShareReviewSheet,
  type SessionShareReviewSheetCopy,
  ShareReviewOutcome,
  uploadStateAfterShareReview,
} from "../session-share-review-sheet";

const COPY: SessionShareReviewSheetCopy = {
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
};

const PREVIEW = [
  { id: "a", label: "row a", detail: "row a detail" },
  { id: "b", label: "row b" },
] as const;

const NO_OPENER = { current: null };

function renderSheet(open = true) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const utils = render(
    <SessionShareReviewSheet
      copy={COPY}
      onCancel={onCancel}
      onConfirm={onConfirm}
      open={open}
      previewItems={PREVIEW}
      returnFocusRef={NO_OPENER}
    />
  );
  return { ...utils, onCancel, onConfirm };
}

function visibility(): HTMLElement {
  return screen.getByTestId("session-share-visibility");
}

describe("SessionShareReviewSheet (ISS-12533)", () => {
  it("previews every row of data that will upload (AC-001)", () => {
    renderSheet();
    const preview = screen.getByTestId("session-share-preview");
    expect(within(preview).getAllByRole("listitem")).toHaveLength(2);
    expect(within(preview).getByText("row a")).toBeInTheDocument();
    expect(within(preview).getByText("row a detail")).toBeInTheDocument();
    expect(within(preview).getByText("row b")).toBeInTheDocument();
  });

  it("offers exactly the two audiences and starts on only me", () => {
    renderSheet();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(DEFAULT_SHARE_AUDIENCE).toBe(ShareAudience.OnlyMe);
    expect(screen.getByRole("radio", { name: "only-me label" })).toBeChecked();
  });

  it("states the resulting visibility for the selected audience before confirm (AC-002)", () => {
    const { onConfirm } = renderSheet();
    expect(visibility()).toHaveTextContent("only-me visibility");

    fireEvent.click(screen.getByRole("radio", { name: "organization label" }));
    expect(visibility()).toHaveTextContent("organization visibility");
    expect(visibility()).not.toHaveTextContent("only-me visibility");
    expect(onConfirm).not.toHaveBeenCalled();

    expect(
      screen.getByRole("button", { name: "confirm" })
    ).toHaveAccessibleDescription("organization visibility");
  });

  it("confirms with the selected audience", () => {
    const { onConfirm, onCancel } = renderSheet();
    fireEvent.click(screen.getByRole("radio", { name: "organization label" }));
    fireEvent.click(screen.getByRole("button", { name: "confirm" }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      ShareAudience.Organization
    );
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels from the cancel control without confirming", () => {
    const { onConfirm, onCancel } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("treats Escape as cancel", () => {
    const { onCancel, onConfirm } = renderSheet();
    fireEvent.keyDown(screen.getByTestId("session-share-review-sheet"), {
      key: "Escape",
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("starts every review from the default audience", () => {
    const { rerender, onCancel, onConfirm } = renderSheet();
    fireEvent.click(screen.getByRole("radio", { name: "organization label" }));

    const props = {
      copy: COPY,
      onCancel,
      onConfirm,
      previewItems: PREVIEW,
      returnFocusRef: NO_OPENER,
    };
    rerender(<SessionShareReviewSheet {...props} open={false} />);
    rerender(<SessionShareReviewSheet {...props} open />);

    expect(screen.getByRole("radio", { name: "only-me label" })).toBeChecked();
    expect(visibility()).toHaveTextContent("only-me visibility");
  });

  it("reports one outcome per review: a second click or a later cancel is ignored", () => {
    const { onConfirm, onCancel } = renderSheet();
    const confirm = screen.getByRole("button", { name: "confirm" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    fireEvent.keyDown(screen.getByTestId("session-share-review-sheet"), {
      key: "Escape",
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("re-arms on the next open, so a new review can end again", () => {
    const { rerender, onCancel, onConfirm } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    const props = {
      copy: COPY,
      onCancel,
      onConfirm,
      previewItems: PREVIEW,
      returnFocusRef: NO_OPENER,
    };
    rerender(<SessionShareReviewSheet {...props} open={false} />);
    rerender(<SessionShareReviewSheet {...props} open />);
    fireEvent.click(screen.getByRole("button", { name: "confirm" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(ShareAudience.OnlyMe);
  });

  it("renders nothing while closed", () => {
    renderSheet(false);
    expect(
      screen.queryByTestId("session-share-review-sheet")
    ).not.toBeInTheDocument();
  });
});

function OpenerHost() {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button onClick={() => setOpen(true)} ref={openerRef} type="button">
        opener
      </button>
      <SessionShareReviewSheet
        copy={COPY}
        onCancel={() => setOpen(false)}
        onConfirm={() => setOpen(false)}
        open={open}
        previewItems={PREVIEW}
        returnFocusRef={openerRef}
      />
    </>
  );
}

function openFromOpener(): HTMLElement {
  render(<OpenerHost />);
  const opener = screen.getByRole("button", { name: "opener" });
  opener.focus();
  fireEvent.click(opener);
  screen.getByTestId("session-share-review-sheet");
  return opener;
}

async function expectFocusBackOn(opener: HTMLElement) {
  await waitFor(() =>
    expect(
      screen.queryByTestId("session-share-review-sheet")
    ).not.toBeInTheDocument()
  );
  await waitFor(() => expect(opener).toHaveFocus());
}

describe("SessionShareReviewSheet focus return (ISS-12533)", () => {
  it("returns focus to the opener after Escape", async () => {
    const opener = openFromOpener();
    fireEvent.keyDown(screen.getByTestId("session-share-review-sheet"), {
      key: "Escape",
    });
    await expectFocusBackOn(opener);
  });

  it("returns focus to the opener after Cancel", async () => {
    const opener = openFromOpener();
    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    await expectFocusBackOn(opener);
  });

  it("returns focus to the opener after Confirm", async () => {
    const opener = openFromOpener();
    fireEvent.click(screen.getByRole("button", { name: "confirm" }));
    await expectFocusBackOn(opener);
  });

  it("returns focus to the opener after the close button", async () => {
    const opener = openFromOpener();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await expectFocusBackOn(opener);
  });

  it("returns focus to the opener after an overlay click", async () => {
    const opener = openFromOpener();
    const overlay = document.querySelector('[data-slot="sheet-overlay"]');
    if (!overlay) {
      throw new Error("sheet overlay not rendered");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.pointerDown(overlay);
    await expectFocusBackOn(opener);
  });
});

describe("uploadStateAfterShareReview (ISS-12533 AC-003)", () => {
  it("leaves a cancelled session local-only", () => {
    expect(uploadStateAfterShareReview(ShareReviewOutcome.Cancelled)).toBe(
      SessionUploadState.LocalOnly
    );
  });

  it("moves a confirmed session to uploading", () => {
    expect(uploadStateAfterShareReview(ShareReviewOutcome.Confirmed)).toBe(
      SessionUploadState.Uploading
    );
  });
});
