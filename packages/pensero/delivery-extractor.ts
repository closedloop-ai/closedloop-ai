import { z } from "zod";
import {
  type PenseroDeliveryPerson,
  type PenseroDeliveryRejection,
  PenseroDeliveryRejectionReason,
  type PenseroDeliveryRow,
  type PenseroDeliverySegment,
} from "./delivery-contract";
import {
  classifyDeliveryItemType,
  classifyDeliveryRole,
  isMeasurablePoints,
  isStorablePoints,
  mayCarryPullRequestReference,
  normalizePersonEmail,
  parseCalendarDate,
  parseInteractionUrl,
  parseReviewPullRequestRef,
} from "./delivery-parse";

const personSchema = z.object({
  id: z.union([z.number(), z.string()]),
  name: z.string(),
  email: z.string(),
  username: z.string(),
});

const deliveryRowSchema = z.object({
  date: z.string(),
  item_id: z.union([z.number(), z.string()]),
  item_type: z.string(),
  role: z.string(),
  title: z.string(),
  url: z.string().nullable().optional(),
  delivery: z.number(),
});

const deliveryResponseSchema = z.object({
  start_date: z.string(),
  end_date: z.string(),
  users: z.array(z.unknown()),
});

const personEntrySchema = z.object({
  user: personSchema,
  deliveries: z.array(z.unknown()),
});

function toIdString(value: number | string): string {
  return typeof value === "string" ? value : String(value);
}

function toPerson(
  raw: z.infer<typeof personSchema>
): PenseroDeliveryPerson | null {
  const email = normalizePersonEmail(raw.email);
  if (!email) {
    return null;
  }
  return {
    providerPersonId: toIdString(raw.id),
    name: raw.name,
    email,
    rawEmail: raw.email,
    rawUsername: raw.username,
  };
}

function toRow(
  raw: unknown,
  person: PenseroDeliveryPerson
): { row: PenseroDeliveryRow } | { rejection: PenseroDeliveryRejection } {
  const parsed = deliveryRowSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      rejection: {
        reason: PenseroDeliveryRejectionReason.MalformedRow,
        itemId: readItemId(raw),
      },
    };
  }
  const wire = parsed.data;
  const itemId = toIdString(wire.item_id);
  if (itemId.trim().length === 0) {
    return {
      rejection: {
        reason: PenseroDeliveryRejectionReason.BlankItemId,
        itemId: null,
      },
    };
  }
  if (!isMeasurablePoints(wire.delivery)) {
    return {
      rejection: {
        reason: PenseroDeliveryRejectionReason.NonMeasurablePoints,
        itemId,
      },
    };
  }
  if (!isStorablePoints(wire.delivery)) {
    return {
      rejection: {
        reason: PenseroDeliveryRejectionReason.PointsOutOfDomain,
        itemId,
      },
    };
  }
  const deliveredOn = parseCalendarDate(wire.date);
  if (!deliveredOn) {
    return {
      rejection: {
        reason: PenseroDeliveryRejectionReason.MalformedDate,
        itemId,
      },
    };
  }
  const itemType = classifyDeliveryItemType(wire.item_type);
  return {
    row: {
      itemId,
      itemType,
      rawItemType: wire.item_type,
      role: classifyDeliveryRole(wire.role),
      rawRole: wire.role,
      points: wire.delivery,
      deliveredOn,
      title: wire.title,
      interaction: parseInteractionUrl(wire.url),
      pullRequest: mayCarryPullRequestReference(itemType, wire.item_type)
        ? parseReviewPullRequestRef(wire.title)
        : null,
      person,
    },
  };
}

function readItemId(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const value = (raw as Record<string, unknown>).item_id;
  if (typeof value === "string" || typeof value === "number") {
    return toIdString(value);
  }
  return null;
}

export function extractDeliverySegment(json: unknown): PenseroDeliverySegment {
  const envelope = deliveryResponseSchema.parse(json);
  const rows: PenseroDeliveryRow[] = [];
  const rowsRejected: PenseroDeliveryRejection[] = [];
  let peopleSeen = 0;
  let peopleRejected = 0;

  for (const rawEntry of envelope.users) {
    const entry = personEntrySchema.safeParse(rawEntry);
    if (!entry.success) {
      peopleRejected += 1;
      for (const rawRow of readRawDeliveries(rawEntry)) {
        rowsRejected.push({
          reason: PenseroDeliveryRejectionReason.MalformedRow,
          itemId: readItemId(rawRow),
        });
      }
      continue;
    }
    peopleSeen += 1;
    const person = toPerson(entry.data.user);
    if (!person) {
      for (const rawRow of entry.data.deliveries) {
        rowsRejected.push({
          reason: PenseroDeliveryRejectionReason.UnbridgeablePerson,
          itemId: readItemId(rawRow),
        });
      }
      continue;
    }
    for (const rawRow of entry.data.deliveries) {
      const result = toRow(rawRow, person);
      if ("row" in result) {
        rows.push(result.row);
      } else {
        rowsRejected.push(result.rejection);
      }
    }
  }

  return {
    startDate: envelope.start_date,
    endDate: envelope.end_date,
    rows,
    rowsRejected,
    peopleSeen,
    peopleRejected,
  };
}

function readRawDeliveries(raw: unknown): unknown[] {
  if (typeof raw !== "object" || raw === null) {
    return [];
  }
  const value = (raw as Record<string, unknown>).deliveries;
  return Array.isArray(value) ? value : [];
}
