import {
  CollaboratorArtifactType,
  DirectCollaboratorSource,
} from "@repo/api/src/types/artifact-collaborators";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentShellCollaborators } from "../document-shell-collaborators";

const { readCollaborators } = vi.hoisted(() => ({
  readCollaborators: vi.fn(),
}));

vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: readCollaborators,
}));

const EMPTY_VALUE_SELECTOR = '[data-slot="grid-empty-value"]';

function settled(entries: ReadonlyArray<readonly [string, unknown]>) {
  return { isPending: false, data: new Map(entries) };
}

function documentEntry(documentId: string, names: readonly string[]) {
  return {
    artifactId: documentId,
    artifactType: CollaboratorArtifactType.Document,
    collaborators: {
      availability: BranchIdentityAvailability.Complete,
      people: names.map((displayName) => ({
        provider: BranchPersonProvider.ClosedLoop,
        id: `id-${displayName}`,
        displayName,
      })),
      sources: {
        [DirectCollaboratorSource.Creator]: BranchIdentityAvailability.Complete,
        [DirectCollaboratorSource.Interactions]:
          BranchIdentityAvailability.Complete,
        [DirectCollaboratorSource.Comments]:
          BranchIdentityAvailability.Complete,
      },
    },
  };
}

describe("DocumentShellCollaborators", () => {
  beforeEach(() => {
    readCollaborators.mockReset();
  });

  it("reads the document's collaborators as a Document artifact", () => {
    readCollaborators.mockReturnValue(settled([]));
    render(<DocumentShellCollaborators documentId="doc-1" />);

    expect(readCollaborators).toHaveBeenCalledWith({
      artifactType: CollaboratorArtifactType.Document,
      artifactIds: ["doc-1"],
      enabled: true,
    });
  });

  it("renders the shared stack for this document's people", () => {
    readCollaborators.mockReturnValue(
      settled([
        ["doc-1", documentEntry("doc-1", ["Ada", "Grace"])],
        ["doc-2", documentEntry("doc-2", ["Linus"])],
      ])
    );
    render(<DocumentShellCollaborators documentId="doc-1" />);

    expect(screen.getByRole("img", { name: "Ada, Grace" })).toBeInTheDocument();
  });

  it("renders nothing while the read is pending", () => {
    readCollaborators.mockReturnValue({ isPending: true, data: undefined });
    const { container } = render(
      <DocumentShellCollaborators documentId="doc-1" />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders the shared empty value, not a stack, when the read has no entry", () => {
    readCollaborators.mockReturnValue(
      settled([["doc-2", documentEntry("doc-2", ["Linus"])]])
    );
    const { container } = render(
      <DocumentShellCollaborators documentId="doc-1" />
    );

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(container.querySelector(EMPTY_VALUE_SELECTOR)).toBeInTheDocument();
  });
});
