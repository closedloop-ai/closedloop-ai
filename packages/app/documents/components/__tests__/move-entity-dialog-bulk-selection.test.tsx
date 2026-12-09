import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { ApiError } from "@repo/app/shared/api/api-error";
import { cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MoveEntityDialog } from "../move-entity-dialog";
import {
  moveButton,
  movedReceipt,
  PROJECTS,
  pickProject,
  renderDialog,
  selectionReceipt,
} from "./support/move-entity-dialog-harness";

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastWarning = vi.fn();
const mockToastError = vi.fn();

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  }),
}));

vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => ({
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  }),
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    warning: (...args: unknown[]) => mockToastWarning(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

const BATCH_MOVE_PATH = "/artifact-links/batch-move";
const _SINGLE_DESCRIPTION_REGEX = /move this item to/;
const _BULK_DESCRIPTION_REGEX = /move these items to/;

describe("MoveEntityDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockResolvedValue(PROJECTS);
    mockPost.mockResolvedValue(movedReceipt("doc-1"));
  });

  afterEach(() => {
    cleanup();
  });

  describe("bulk selection in one request (ISS-14191)", () => {
    const BULK_ENTITIES = [
      { id: "doc-1", projectId: "p-alpha" },
      { id: "doc-2", projectId: "p-alpha" },
    ];

    async function moveBulk(user: ReturnType<typeof userEvent.setup>) {
      await waitFor(() => expect(mockGet).toHaveBeenCalled());
      await pickProject(user, "Beta");
      await user.click(moveButton());
    }

    it("AC-1 counts a parent and its selected downstream child once", async () => {
      const user = userEvent.setup({ delay: null });
      const onOpenChange = vi.fn();
      mockPost.mockResolvedValue(selectionReceipt(["doc-1"], [], ["doc-2"]));
      renderDialog(
        <MoveEntityDialog
          entities={BULK_ENTITIES}
          onOpenChange={onOpenChange}
          open
        />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          "Moved 1 item successfully"
        )
      );
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(mockPost).toHaveBeenCalledWith(BATCH_MOVE_PATH, {
        artifactId: "doc-1",
        additionalArtifactIds: ["doc-2"],
        targetProjectId: "p-beta",
        includeDownstream: true,
        surface: ArtifactStatusEditSurface.Bulk,
      });
      expect(mockToastWarning).not.toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it("warns with the split when the server reports a selected item not found", async () => {
      const user = userEvent.setup({ delay: null });
      const onOpenChange = vi.fn();
      mockPost.mockResolvedValue(selectionReceipt(["doc-1"], ["doc-2"]));
      renderDialog(
        <MoveEntityDialog
          entities={BULK_ENTITIES}
          onOpenChange={onOpenChange}
          open
        />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastWarning).toHaveBeenCalledWith(
          "Moved 1 of 2 items. 1 failed."
        )
      );
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(mockToastSuccess).not.toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    // ISS-14191, Daveth Oakhurst ruling 2026-11-15: over the shared limit, Move
    // goes one request per entity.
    it("moves a selection one over the shared limit one request per item", async () => {
      const user = userEvent.setup({ delay: null });
      const onOpenChange = vi.fn();
      const overLimit = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
        (_, index) => ({ id: `doc-${index}`, projectId: "p-alpha" })
      );
      mockPost.mockImplementation(
        (_path: string, input: { artifactId: string }) =>
          Promise.resolve(movedReceipt(input.artifactId))
      );
      renderDialog(
        <MoveEntityDialog
          entities={overLimit}
          onOpenChange={onOpenChange}
          open
        />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          `Moved ${BATCH_MUTATION_ENTITY_LIMIT + 1} items successfully`
        )
      );
      expect(mockPost.mock.calls.map((call) => call[1])).toEqual(
        overLimit.map((item) => ({
          artifactId: item.id,
          targetProjectId: "p-beta",
          includeDownstream: true,
          surface: ArtifactStatusEditSurface.Bulk,
        }))
      );
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    // ISS-14491 E, Daveth Oakhurst 2026-11-24: a row already in the destination
    // is a no-op, so the existing toast counts only the rows that moved.
    it("E counts only the rows that moved over the shared limit", async () => {
      const user = userEvent.setup({ delay: null });
      const overLimit = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
        (_, index) => ({
          id: `doc-${index}`,
          projectId: index === 0 ? "p-beta" : "p-alpha",
        })
      );
      mockPost.mockImplementation(
        (_path: string, input: { artifactId: string }) =>
          Promise.resolve(
            input.artifactId === "doc-0"
              ? { movedArtifacts: [] }
              : movedReceipt(input.artifactId)
          )
      );
      renderDialog(
        <MoveEntityDialog entities={overLimit} onOpenChange={vi.fn()} open />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          `Moved ${BATCH_MUTATION_ENTITY_LIMIT} items successfully`
        )
      );
      expect(mockToastWarning).not.toHaveBeenCalled();
    });

    // ISS-14491 E, Daveth Oakhurst 2026-11-24: the toast counts the selected rows
    // that moved, including a child its parent's request moved first.
    it("E counts a selected child its parent's request moved over the shared limit", async () => {
      const user = userEvent.setup({ delay: null });
      const overLimit = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
        (_, index) => ({ id: `doc-${index}`, projectId: "p-alpha" })
      );
      mockPost.mockImplementation(
        (_path: string, input: { artifactId: string }) => {
          if (input.artifactId === "doc-0") {
            return Promise.resolve({
              movedArtifacts: ["doc-0", "doc-1"].map((id) => ({
                id,
                type: ArtifactType.Document,
              })),
            });
          }
          return Promise.resolve(
            input.artifactId === "doc-1"
              ? { movedArtifacts: [] }
              : movedReceipt(input.artifactId)
          );
        }
      );
      renderDialog(
        <MoveEntityDialog entities={overLimit} onOpenChange={vi.fn()} open />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          `Moved ${BATCH_MUTATION_ENTITY_LIMIT + 1} items successfully`
        )
      );
      expect(mockToastWarning).not.toHaveBeenCalled();
    });

    // ISS-14491 E (T11-E-ROOT): a selected root already in the target whose
    // downstream moves is counted, as the server counts it in movedRootIds.
    it("E counts a selected root whose own request moved only its child over the shared limit", async () => {
      const user = userEvent.setup({ delay: null });
      const overLimit = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
        (_, index) => ({ id: `doc-${index}`, projectId: "p-alpha" })
      );
      mockPost.mockImplementation(
        (_path: string, input: { artifactId: string }) =>
          Promise.resolve(
            input.artifactId === "doc-0"
              ? movedReceipt("child-of-doc-0")
              : movedReceipt(input.artifactId)
          )
      );
      renderDialog(
        <MoveEntityDialog entities={overLimit} onOpenChange={vi.fn()} open />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          `Moved ${BATCH_MUTATION_ENTITY_LIMIT + 1} items successfully`
        )
      );
      expect(mockToastWarning).not.toHaveBeenCalled();
    });

    it("E counts a selected child as moved when its own request failed after its parent moved it", async () => {
      const user = userEvent.setup({ delay: null });
      const overLimit = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
        (_, index) => ({ id: `doc-${index}`, projectId: "p-alpha" })
      );
      mockPost.mockImplementation(
        (_path: string, input: { artifactId: string }) => {
          if (input.artifactId === "doc-1") {
            return Promise.reject(new ApiError("Not found", 404));
          }
          return Promise.resolve(
            input.artifactId === "doc-0"
              ? {
                  movedArtifacts: ["doc-0", "doc-1"].map((id) => ({
                    id,
                    type: ArtifactType.Document,
                  })),
                }
              : movedReceipt(input.artifactId)
          );
        }
      );
      renderDialog(
        <MoveEntityDialog entities={overLimit} onOpenChange={vi.fn()} open />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          `Moved ${BATCH_MUTATION_ENTITY_LIMIT + 1} items successfully`
        )
      );
      expect(mockToastWarning).not.toHaveBeenCalled();
    });

    it("warns with the per-item split over the shared limit", async () => {
      const user = userEvent.setup({ delay: null });
      const overLimit = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
        (_, index) => ({ id: `doc-${index}`, projectId: "p-alpha" })
      );
      mockPost.mockImplementation(
        (_path: string, input: { artifactId: string }) =>
          input.artifactId === "doc-0"
            ? Promise.reject(new ApiError("Not found", 404))
            : Promise.resolve(movedReceipt(input.artifactId))
      );
      renderDialog(
        <MoveEntityDialog entities={overLimit} onOpenChange={vi.fn()} open />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastWarning).toHaveBeenCalledWith(
          `Moved ${BATCH_MUTATION_ENTITY_LIMIT} of ${BATCH_MUTATION_ENTITY_LIMIT + 1} items. 1 failed.`
        )
      );
      expect(mockPost).toHaveBeenCalledTimes(BATCH_MUTATION_ENTITY_LIMIT + 1);
      expect(
        mockPost.mock.calls.some((call) => "additionalArtifactIds" in call[1])
      ).toBe(false);
    });

    it("sends a selection of exactly the shared limit in one request", async () => {
      const user = userEvent.setup({ delay: null });
      const atCap = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT },
        (_, index) => ({ id: `doc-${index}`, projectId: "p-alpha" })
      );
      mockPost.mockResolvedValue(selectionReceipt(["doc-0"]));
      renderDialog(
        <MoveEntityDialog entities={atCap} onOpenChange={vi.fn()} open />
      );

      await moveBulk(user);

      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(mockPost.mock.calls[0]?.[1].additionalArtifactIds).toHaveLength(
        BATCH_MUTATION_ENTITY_LIMIT - 1
      );
    });

    it("reports a refused selection as failed, posts it once, and stays open", async () => {
      const user = userEvent.setup({ delay: null });
      const onOpenChange = vi.fn();
      // A refusal other than 404 (here a 500) never retries per item.
      mockPost.mockRejectedValue(new ApiError("Internal error", 500));
      renderDialog(
        <MoveEntityDialog
          entities={BULK_ENTITIES}
          onOpenChange={onOpenChange}
          open
        />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastError).toHaveBeenCalledWith(
          "Failed to move items. Please try again."
        )
      );
      // The selection is one transaction: no per-item retry, no success count.
      expect(mockPost).toHaveBeenCalledTimes(1);
      expect(mockToastSuccess).not.toHaveBeenCalled();
      expect(mockToastWarning).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
      await waitFor(() => expect(moveButton()).toBeEnabled());
    });

    // ISS-14191: an older server answers 404 when the FIRST selected item
    // alone is missing, so the rest still go one request per entity.
    it("moves the rest one per item when an older server reports the first item missing", async () => {
      const user = userEvent.setup({ delay: null });
      mockPost.mockImplementation(
        (_path: string, input: { artifactId: string }) =>
          input.artifactId === "doc-1"
            ? Promise.reject(new ApiError("Artifact not found", 404))
            : Promise.resolve(movedReceipt(input.artifactId))
      );
      renderDialog(
        <MoveEntityDialog
          entities={BULK_ENTITIES}
          onOpenChange={vi.fn()}
          open
        />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastWarning).toHaveBeenCalledWith(
          "Moved 1 of 2 items. 1 failed."
        )
      );
      expect(mockPost.mock.calls.map((call) => call[1].artifactId)).toEqual([
        "doc-1",
        "doc-2",
      ]);
      expect(mockToastSuccess).not.toHaveBeenCalled();
    });

    it("shows the failure toast, never a success count, when the new server finds nothing movable", async () => {
      const user = userEvent.setup({ delay: null });
      const onOpenChange = vi.fn();
      // The new route answers 404 only when nothing selected is movable, so
      // each item on its own is missing too.
      mockPost.mockRejectedValue(new ApiError("Artifact not found", 404));
      renderDialog(
        <MoveEntityDialog
          entities={BULK_ENTITIES}
          onOpenChange={onOpenChange}
          open
        />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastError).toHaveBeenCalledWith(
          "Failed to move items. Please try again."
        )
      );
      expect(mockToastSuccess).not.toHaveBeenCalled();
      expect(mockToastWarning).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it("AC-2 posts the rest one per entity when an older server reports no roots", async () => {
      const user = userEvent.setup({ delay: null });
      const onSuccess = vi.fn();
      // An older route strips `additionalArtifactIds` and moves `artifactId`
      // alone, answering without `movedRootIds`.
      mockPost.mockImplementation(
        (_path: string, input: { artifactId: string }) =>
          Promise.resolve(movedReceipt(input.artifactId))
      );
      renderDialog(
        <MoveEntityDialog
          entities={BULK_ENTITIES}
          onOpenChange={vi.fn()}
          onSuccess={onSuccess}
          open
        />
      );

      await moveBulk(user);

      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith(
          "Moved 2 items successfully"
        )
      );
      expect(mockPost.mock.calls.map((call) => call[1])).toEqual([
        {
          artifactId: "doc-1",
          additionalArtifactIds: ["doc-2"],
          targetProjectId: "p-beta",
          includeDownstream: true,
          surface: ArtifactStatusEditSurface.Bulk,
        },
        {
          artifactId: "doc-2",
          targetProjectId: "p-beta",
          includeDownstream: true,
          surface: ArtifactStatusEditSurface.Bulk,
        },
      ]);
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
  });
});
