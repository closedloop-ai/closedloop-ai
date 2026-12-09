import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  NotificationCategory,
  NotificationType,
} from "@repo/api/src/types/notification";
import { contractHarness } from "@repo/app/shared/remembered-view/testing/contract-harness";
import { useCallback } from "react";
import { z } from "zod";
import { InboxQuickFilter } from "../lib/inbox-quick-filters";
import {
  INBOX_REMEMBERED_VIEW,
  INBOX_VIEW_KEY,
  useInboxRememberedView,
} from "../lib/inbox-remembered-view";

type InboxFields = (typeof INBOX_REMEMBERED_VIEW)["fields"];

const STRINGS = z.array(z.string());
const USER_A = "68df578d-c667-7e21-8131-c2dd9071b493";
const USER_B = "019c24db-a261-738f-8eff-ea275fb27471";
const PROJECT_A = "019c24db-a261-738f-8eff-ea275fb27472";
const PROJECT_B = "019c24db-a261-738f-8eff-ea275fb27473";

export const INBOX_CONTRACT_HARNESS = contractHarness(
  INBOX_REMEMBERED_VIEW,
  INBOX_VIEW_KEY,
  {
    alternates: {
      quickFilters: [InboxQuickFilter.Archived],
      category: [NotificationCategory.Conversation],
      type: [NotificationType.ThreadReply],
      artifactType: [ArtifactType.Session],
      from: [USER_B],
      projectId: [PROJECT_B],
    },
    corrupt: {
      quickFilters: 7,
      category: 7,
      type: 7,
      artifactType: 7,
      from: 7,
      projectId: 7,
    },
    samples: {
      quickFilters: [
        InboxQuickFilter.Bookmarked,
        InboxQuickFilter.DirectMentions,
      ],
      category: [NotificationCategory.Direct],
      type: [NotificationType.Mention],
      artifactType: [ArtifactType.Branch],
      from: [USER_A],
      projectId: [PROJECT_A],
    },
    useSurface: useInboxSurface,
  }
);

function useInboxSurface() {
  const view = useInboxRememberedView();
  const {
    setQuickFilters,
    setCategory,
    setType,
    setArtifactType,
    setFrom,
    setProjectId,
  } = view;
  const set = useCallback(
    (field: keyof InboxFields, value: unknown) => {
      const setters: Record<keyof InboxFields, (next: string[]) => boolean> = {
        quickFilters: setQuickFilters,
        category: setCategory,
        type: setType,
        artifactType: setArtifactType,
        from: setFrom,
        projectId: setProjectId,
      };
      setters[field](STRINGS.parse(value));
    },
    [
      setQuickFilters,
      setCategory,
      setType,
      setArtifactType,
      setFrom,
      setProjectId,
    ]
  );
  return { isReady: view.isReady, reset: view.reset, set, value: view.value };
}
