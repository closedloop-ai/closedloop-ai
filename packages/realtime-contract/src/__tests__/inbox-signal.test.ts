import { describe, expect, it } from "vitest";
import { ChannelKind, formatChannelAddress, utf8ByteLength } from "../channels";
import {
  MAX_SIGNAL_PAYLOAD_BYTES,
  parseSignalEnvelope,
  serializeSignalEnvelope,
} from "../signal";
import {
  InboxChangeKind,
  InboxSignalType,
  inboxSignalDataSchema,
  SignalTypes,
} from "../signals";

const orgId = "68df578d-c667-7e21-8131-c2dd9071b493";
const userId = "019c24db-a261-738f-8eff-ea275fb27471";
const notificationId = "019c24db-a261-738f-8eff-ea275fb27472";

describe("inbox refetch hints", () => {
  it.each(Object.values(InboxChangeKind))(
    "round-trips %s below the envelope cap",
    (change) => {
      const data = SignalTypes[ChannelKind.Notifications][
        InboxSignalType.Changed
      ].parse({ notificationId, change });
      const envelope = {
        c: formatChannelAddress(ChannelKind.Notifications, orgId, [userId]),
        t: InboxSignalType.Changed,
        d: data,
        ts: 1_700_000_000_000,
        tp: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      };
      const serialized = serializeSignalEnvelope(envelope);
      expect(utf8ByteLength(serialized)).toBeLessThan(MAX_SIGNAL_PAYLOAD_BYTES);
      expect(parseSignalEnvelope(serialized)).toEqual({
        success: true,
        envelope,
      });
    }
  );

  it.each(["snippet", "title", "message", "payload"])(
    "rejects content in %s",
    (field) => {
      expect(
        inboxSignalDataSchema.safeParse({
          notificationId,
          change: InboxChangeKind.Created,
          [field]: "private content",
        }).success
      ).toBe(false);
    }
  );

  it.each([
    { notificationId: "invalid", change: InboxChangeKind.Created },
    { notificationId, change: "unknown" },
    { notificationId },
  ])("rejects malformed hints", (data) => {
    expect(inboxSignalDataSchema.safeParse(data).success).toBe(false);
  });
});
