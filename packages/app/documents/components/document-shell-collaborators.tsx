"use client";

import { useDocumentShellCollaborators } from "@repo/app/documents/hooks/use-document-shell-collaborators";
import {
  Collaborators,
  collaboratorPeopleFromSource,
} from "@repo/app/shared/components/collaborators";

export function DocumentShellCollaborators({
  documentId,
}: {
  documentId: string;
}) {
  const { collaborators, isPending } = useDocumentShellCollaborators(
    documentId,
    true
  );
  if (isPending) {
    return null;
  }
  return <Collaborators people={collaboratorPeopleFromSource(collaborators)} />;
}
