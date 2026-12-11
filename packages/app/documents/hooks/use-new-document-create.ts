"use client";

import type { Document, DocumentStatus } from "@repo/api/src/types/document";
import {
  DocumentType,
  fallbackStatusForSubtype,
} from "@repo/api/src/types/document";
import {
  type CreateFailureAccount,
  describeCreateTimeout,
} from "@repo/app/shared/components/artifact-creation/creation-failure";
import type { MutationToastOptions } from "@repo/app/shared/query/query-client";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { getDocumentRoute } from "../lib/document-navigation";
import { useCreateDocument } from "./use-documents";

const ORG_LEVEL_DOCUMENT_TYPE: DocumentType = DocumentType.Doc;

export const NEW_DOCUMENT_CREATE_FAILURE_FALLBACK =
  "Couldn't create the document. Please try again.";

export const NEW_DOCUMENT_CREATE_FAILURE_TITLE =
  "Couldn't create this document";

export type NewDocumentCreateFailure = CreateFailureAccount & {
  title: string;
};

export type NewDocumentCreateDetails = {
  content?: string;
  assigneeId?: string | null;
  status?: DocumentStatus;
  navigate?: boolean;
};

export type NewDocumentCreateHandlers = {
  onCreated?: (artifact: Document) => void;
  onFailure: (failure: NewDocumentCreateFailure) => void;
};

export function useNewDocumentCreate(
  options?: Readonly<MutationToastOptions>,
  initialStatus?: DocumentStatus
): {
  create: (
    title: string,
    handlers: NewDocumentCreateHandlers,
    details?: NewDocumentCreateDetails
  ) => void;
  isSaving: boolean;
} {
  const buildOrgPath = useOrgPath();
  const navigation = useNavigation();
  const createDocument = useCreateDocument(options);

  const create = (
    title: string,
    handlers: NewDocumentCreateHandlers,
    details?: NewDocumentCreateDetails
  ) => {
    createDocument.mutate(
      {
        type: ORG_LEVEL_DOCUMENT_TYPE,
        title,
        content: details?.content ?? "",
        status:
          details?.status ??
          initialStatus ??
          fallbackStatusForSubtype(ORG_LEVEL_DOCUMENT_TYPE),
        ...(details?.assigneeId ? { assigneeId: details.assigneeId } : {}),
      },
      {
        onSuccess: (artifact) => {
          handlers.onCreated?.(artifact);
          if (details?.navigate === false) {
            return;
          }
          const route = getDocumentRoute(artifact);
          if (route) {
            navigation.navigate(buildOrgPath(route));
          }
        },
        onError: (mutationError: Error) => {
          handlers.onFailure(describeCreateFailure(mutationError));
        },
      }
    );
  };

  return { create, isSaving: createDocument.isPending };
}

function describeCreateFailure(error: Error): NewDocumentCreateFailure {
  const timeout = describeCreateTimeout(error);
  if (timeout) {
    return timeout;
  }
  return {
    title: NEW_DOCUMENT_CREATE_FAILURE_TITLE,
    description: error.message || NEW_DOCUMENT_CREATE_FAILURE_FALLBACK,
  };
}
