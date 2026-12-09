import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { useArtifactRowPlacement } from "@repo/app/projects/hooks/use-artifact-row-placement";
import { BULK_NEST_ACTION_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import type { MixedBulkActionRequest } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { genericArtifacts } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  capability: vi.fn(),
  get: vi.fn(),
  mutate: vi.fn(() => Promise.resolve()),
  permission: vi.fn(),
  version: vi.fn(),
}));

vi.mock("@repo/app/projects/hooks/use-artifact-placement", () => ({
  cachedArtifactPlacementVersion: mocks.version,
  readArtifactPlacementCapability: mocks.capability,
  useArtifactPlacementPermission: mocks.permission,
  useArtifactPlacement: () => ({ mutateAsync: mocks.mutate }),
}));
vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => ({ get: mocks.get }),
}));

const [FIRST, SECOND, OTHER_PROJECT, TARGET] = genericArtifacts;
if (!(FIRST && SECOND && OTHER_PROJECT && TARGET)) {
  throw new Error("Expected four fixture artifacts");
}
const PROJECT_A = "11111111-1111-4111-8111-111111111111";
const PROJECT_B = "22222222-2222-4222-8222-222222222222";
const PROJECTS: Record<string, string> = {
  [FIRST.id]: PROJECT_A,
  [SECOND.id]: PROJECT_A,
  [OTHER_PROJECT.id]: PROJECT_B,
  [TARGET.id]: PROJECT_A,
};
const SELECTED = new Set([FIRST.id, OTHER_PROJECT.id, SECOND.id]);

function bulkRow(id: string) {
  return { id, kind: ArtifactBulkKind.Document, label: id };
}

function renderPort(confirm: (request: MixedBulkActionRequest) => boolean) {
  return renderHook(() =>
    useArtifactRowPlacement({
      sortActive: false,
      projectIdOf: (artifactId) => PROJECTS[artifactId],
      projectIds: [PROJECT_A, PROJECT_B],
      mixedSelection: { confirm, toBulkRow: bulkRow },
    })
  ).result.current;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.capability.mockReturnValue(true);
  mocks.permission.mockReturnValue(true);
  mocks.get.mockRejectedValue(new Error("no tree in this case"));
  mocks.version.mockReturnValue("version-1");
});

describe("a mixed selection's nest on Documents and Issues", () => {
  it("lets the dragged row start the drop when its own nest is valid", () => {
    const port = renderPort(vi.fn());
    expect(port.canDrop(FIRST, TARGET, "inside", SELECTED)).toBe(true);
    expect(port.canDrop(OTHER_PROJECT, TARGET, "inside", SELECTED)).toBe(false);
  });

  it("asks first, naming Nest and the row in another project, and places nothing yet", () => {
    const confirm = vi.fn(() => true);
    const port = renderPort(confirm);

    port.onDrop(FIRST, TARGET, "inside", SELECTED);

    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actionLabel: BULK_NEST_ACTION_LABEL,
        applicableRows: [bulkRow(FIRST.id), bulkRow(SECOND.id)],
        inapplicableRows: [bulkRow(OTHER_PROJECT.id)],
        selectedRows: [...SELECTED].map(bulkRow),
      })
    );
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("places only the rows that can take the nest, in one request, on confirm", async () => {
    const confirm = vi.fn((_request: MixedBulkActionRequest) => true);
    const port = renderPort(confirm);
    port.onDrop(FIRST, TARGET, "inside", SELECTED);
    const request = confirm.mock.calls[0]?.[0];
    if (!request) {
      throw new Error("Expected the mixed nest to ask first");
    }

    await request.execute();

    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        destinationProjectId: PROJECT_A,
        sourceArtifactIds: [FIRST.id, SECOND.id],
        targetArtifactId: TARGET.id,
      })
    );
  });

  it("asks nothing and places every row when the whole selection can take it", () => {
    const confirm = vi.fn(() => true);
    const port = renderPort(confirm);

    port.onDrop(FIRST, TARGET, "inside", new Set([FIRST.id, SECOND.id]));

    expect(confirm).not.toHaveBeenCalled();
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sourceArtifactIds: [FIRST.id, SECOND.id] })
    );
  });
});
