"use client";

import {
  NotificationCategory,
  NotificationType,
} from "@repo/api/src/types/notification";
import { INBOX_ARTIFACT_TYPES } from "@repo/app/inbox/lib/inbox-artifact-types";
import { z } from "zod";
import { idListField } from "../../shared/remembered-view/field-kinds";
import { defineRememberedView } from "../../shared/remembered-view/remembered-view-declaration";
import { useOwnRecordStore } from "../../shared/remembered-view/remembered-view-stores";
import { useRememberedView } from "../../shared/remembered-view/use-remembered-view";
import { isInboxQuickFilter } from "./inbox-quick-filters";

const isUuid = (id: string) => z.uuid().safeParse(id).success;

const offered = (values: readonly string[]) => (id: string) =>
  values.includes(id);

const INBOX_FIELDS = {
  quickFilters: idListField<never>({ default: [], keep: isInboxQuickFilter }),
  category: idListField<never>({
    default: [],
    keep: offered(Object.values(NotificationCategory)),
  }),
  type: idListField<never>({
    default: [],
    keep: offered(Object.values(NotificationType)),
  }),
  artifactType: idListField<never>({
    default: [],
    keep: offered(INBOX_ARTIFACT_TYPES),
  }),
  from: idListField<never>({ default: [], keep: isUuid }),
  projectId: idListField<never>({ default: [], keep: isUuid }),
};

export const INBOX_REMEMBERED_VIEW = defineRememberedView({
  fields: INBOX_FIELDS,
  id: "inbox",
  keyPrefix: "table:view:",
});

export const INBOX_VIEW_KEY = "inbox";

export function useInboxRememberedView() {
  const store = useOwnRecordStore(INBOX_REMEMBERED_VIEW, INBOX_VIEW_KEY);
  return useRememberedView(INBOX_REMEMBERED_VIEW, { store });
}
