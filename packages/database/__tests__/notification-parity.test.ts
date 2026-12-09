import {
  ArtifactSubscriptionLevel,
  ArtifactSubscriptionOrigin,
  NotificationActorKind,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationDeviceKind,
  NotificationPreferenceScope,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { expect, expectTypeOf, test } from "vitest";
import {
  ArtifactSubscriptionLevel as PersistedArtifactSubscriptionLevel,
  ArtifactSubscriptionOrigin as PersistedArtifactSubscriptionOrigin,
  NotificationActorKind as PersistedNotificationActorKind,
  NotificationCategory as PersistedNotificationCategory,
  NotificationChannel as PersistedNotificationChannel,
  NotificationDeliveryStatus as PersistedNotificationDeliveryStatus,
  NotificationDeviceKind as PersistedNotificationDeviceKind,
  NotificationPreferenceScope as PersistedNotificationPreferenceScope,
  NotificationSource as PersistedNotificationSource,
  NotificationType as PersistedNotificationType,
} from "../generated/enums";

test("NotificationType persisted and shared values agree", () => {
  expectTypeOf<PersistedNotificationType>().toEqualTypeOf<NotificationType>();
  expect(new Set(Object.values(PersistedNotificationType))).toEqual(
    new Set(Object.values(NotificationType))
  );
});
test("NotificationCategory persisted and shared values agree", () => {
  expectTypeOf<PersistedNotificationCategory>().toEqualTypeOf<NotificationCategory>();
  expect(new Set(Object.values(PersistedNotificationCategory))).toEqual(
    new Set(Object.values(NotificationCategory))
  );
});
test("NotificationSource persisted and shared values agree", () => {
  expectTypeOf<PersistedNotificationSource>().toEqualTypeOf<NotificationSource>();
  expect(new Set(Object.values(PersistedNotificationSource))).toEqual(
    new Set(Object.values(NotificationSource))
  );
});
test("NotificationActorKind persisted and shared values agree", () => {
  expectTypeOf<PersistedNotificationActorKind>().toEqualTypeOf<NotificationActorKind>();
  expect(new Set(Object.values(PersistedNotificationActorKind))).toEqual(
    new Set(Object.values(NotificationActorKind))
  );
});
test("ArtifactSubscriptionLevel persisted and shared values agree", () => {
  expectTypeOf<PersistedArtifactSubscriptionLevel>().toEqualTypeOf<ArtifactSubscriptionLevel>();
  expect(new Set(Object.values(PersistedArtifactSubscriptionLevel))).toEqual(
    new Set(Object.values(ArtifactSubscriptionLevel))
  );
});
test("ArtifactSubscriptionOrigin persisted and shared values agree", () => {
  expectTypeOf<PersistedArtifactSubscriptionOrigin>().toEqualTypeOf<ArtifactSubscriptionOrigin>();
  expect(new Set(Object.values(PersistedArtifactSubscriptionOrigin))).toEqual(
    new Set(Object.values(ArtifactSubscriptionOrigin))
  );
});
test("NotificationPreferenceScope persisted and shared values agree", () => {
  expectTypeOf<PersistedNotificationPreferenceScope>().toEqualTypeOf<NotificationPreferenceScope>();
  expect(new Set(Object.values(PersistedNotificationPreferenceScope))).toEqual(
    new Set(Object.values(NotificationPreferenceScope))
  );
});
test("NotificationDeviceKind persisted and shared values agree", () => {
  expectTypeOf<PersistedNotificationDeviceKind>().toEqualTypeOf<NotificationDeviceKind>();
  expect(new Set(Object.values(PersistedNotificationDeviceKind))).toEqual(
    new Set(Object.values(NotificationDeviceKind))
  );
});
test("NotificationChannel persisted and shared values agree", () => {
  expectTypeOf<PersistedNotificationChannel>().toEqualTypeOf<NotificationChannel>();
  expect(new Set(Object.values(PersistedNotificationChannel))).toEqual(
    new Set(Object.values(NotificationChannel))
  );
});
test("NotificationDeliveryStatus persisted and shared values agree", () => {
  expectTypeOf<PersistedNotificationDeliveryStatus>().toEqualTypeOf<NotificationDeliveryStatus>();
  expect(new Set(Object.values(PersistedNotificationDeliveryStatus))).toEqual(
    new Set(Object.values(NotificationDeliveryStatus))
  );
});
