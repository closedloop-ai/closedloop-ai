import { withDb } from "@repo/database";
import { backfillOwnerSubscriptions } from "./service/backfill";
import {
  type CommentWrittenInput,
  commentWritten,
  type RecordCommentCreatedInput,
} from "./service/comment";
import {
  type DocumentMentionsInput,
  directEvent,
  documentMentions,
  type OwnershipChangedInput,
  ownershipChanged,
} from "./service/events";
import { type PreferenceInput, setPreference } from "./service/preferences";
import {
  removeThreadSubscription,
  type SubscriptionInput,
  setArtifactSubscription,
} from "./service/subscriptions";
import {
  runNotificationWrite,
  runNotificationWriteBatch,
} from "./service/write";

export const notificationService = {
  recordCommentCreated(input: RecordCommentCreatedInput) {
    return runNotificationWrite((tx) => commentWritten(tx, input));
  },
  commentWritten(input: CommentWrittenInput) {
    return runNotificationWrite((tx) => commentWritten(tx, input));
  },
  commentWrittenBatch(
    organizationId: string,
    comments: readonly Omit<CommentWrittenInput, "organizationId">[]
  ) {
    return runNotificationWriteBatch(
      comments.map(
        (comment) => (tx) => commentWritten(tx, { ...comment, organizationId })
      )
    );
  },
  ownershipChanged(input: OwnershipChangedInput) {
    return runNotificationWrite((tx) => ownershipChanged(tx, input));
  },
  ownershipChangedBatch(
    organizationId: string,
    changes: readonly Omit<OwnershipChangedInput, "organizationId">[]
  ) {
    return runNotificationWriteBatch(
      changes.map(
        (change) => (tx) => ownershipChanged(tx, { ...change, organizationId })
      )
    );
  },
  documentMentions(input: DocumentMentionsInput) {
    return runNotificationWrite((tx) => documentMentions(tx, input));
  },
  directEvent(input: Parameters<typeof directEvent>[1]) {
    return runNotificationWrite((tx) => directEvent(tx, input));
  },
  setArtifactSubscription(input: SubscriptionInput) {
    return withDb.tx((tx) => setArtifactSubscription(tx, input));
  },
  removeThreadSubscription(
    input: Parameters<typeof removeThreadSubscription>[1]
  ) {
    return withDb.tx((tx) => removeThreadSubscription(tx, input));
  },
  setPreference(input: PreferenceInput) {
    return withDb.tx((tx) => setPreference(tx, input));
  },
  backfillOwnerSubscriptions(organizationId: string) {
    return backfillOwnerSubscriptions(organizationId);
  },
};
