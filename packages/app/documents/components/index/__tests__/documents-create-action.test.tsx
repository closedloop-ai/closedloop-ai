import { DocumentStatus } from "@repo/api/src/types/document";
import { GenericArtifactStatus } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  composerProps: vi.fn(),
}));

vi.mock(
  "@repo/app/documents/components/index/document-creation-dialog",
  () => ({
    DocumentCreationDialog: (props: {
      open: boolean;
      initialStatus?: DocumentStatus;
      onOpenChange: (open: boolean) => void;
    }) => {
      mocks.composerProps(props);
      return (
        <div data-testid="document-composer">
          <span data-testid="composer-open">{String(props.open)}</span>
        </div>
      );
    },
  })
);

import {
  DocumentsCreateAction,
  DocumentsCreateProvider,
  useDocumentsCreateAction,
} from "@repo/app/documents/components/index/documents-create-action";

const NEW_DOCUMENT_REGEX = /new document/i;
const NEW_PRD_REGEX = /new prd/i;

afterEach(() => {
  vi.clearAllMocks();
  cleanup();
});

describe("DocumentsCreateAction", () => {
  it("mounts the composer with no flag provider or assignment", () => {
    render(<DocumentsCreateAction />);

    expect(screen.getByTestId("document-composer")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: NEW_DOCUMENT_REGEX })
    ).toBeInTheDocument();
  });

  it("names the action 'New Document' (type-agnostic, not 'New PRD')", () => {
    render(<DocumentsCreateAction />);
    expect(
      screen.getByRole("button", { name: NEW_DOCUMENT_REGEX })
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: NEW_PRD_REGEX })).toBeNull();
  });

  it("opens the composer when invoked, with no project or team scope", () => {
    render(<DocumentsCreateAction />);

    expect(screen.getByTestId("composer-open")).toHaveTextContent("false");

    fireEvent.click(screen.getByRole("button", { name: NEW_DOCUMENT_REGEX }));

    expect(screen.getByTestId("composer-open")).toHaveTextContent("true");
    const lastProps = mocks.composerProps.mock.calls.at(-1)?.[0];
    expect(lastProps).toMatchObject({
      open: true,
      initialStatus: DocumentStatus.Draft,
    });
    expect(lastProps).not.toHaveProperty("projectId");
    expect(lastProps).not.toHaveProperty("teamId");
    expect(lastProps).not.toHaveProperty("onSuccess");
  });

  it("closes the composer when it reports onOpenChange(false)", () => {
    render(<DocumentsCreateAction />);
    fireEvent.click(screen.getByRole("button", { name: NEW_DOCUMENT_REGEX }));
    expect(screen.getByTestId("composer-open")).toHaveTextContent("true");

    const lastProps = mocks.composerProps.mock.calls.at(-1)?.[0];
    act(() => {
      lastProps.onOpenChange(false);
    });

    expect(screen.getByTestId("composer-open")).toHaveTextContent("false");
  });
});

function BoardCreateAction() {
  const onRequestCreate = useDocumentsCreateAction();
  return (
    <button
      onClick={() => onRequestCreate?.(GenericArtifactStatus.InReview)}
      type="button"
    >
      Board create
    </button>
  );
}

describe("DocumentsCreateProvider", () => {
  it("shares one composer between header create and add-in-lane, the lane's status pre-filled", () => {
    render(
      <DocumentsCreateProvider>
        <DocumentsCreateAction label="Add document" />
        <BoardCreateAction />
      </DocumentsCreateProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Board create" }));
    expect(screen.getAllByTestId("document-composer")).toHaveLength(1);
    expect(mocks.composerProps.mock.calls.at(-1)?.[0]).toMatchObject({
      open: true,
      initialStatus: DocumentStatus.InReview,
    });
    fireEvent.click(screen.getByRole("button", { name: "Add document" }));
    expect(screen.getAllByTestId("document-composer")).toHaveLength(1);
    expect(mocks.composerProps.mock.calls.at(-1)?.[0]).toMatchObject({
      open: true,
      initialStatus: DocumentStatus.Draft,
    });
  });
});
