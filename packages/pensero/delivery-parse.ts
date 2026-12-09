import {
  PenseroDeliveryItemType,
  type PenseroDeliveryItemType as PenseroDeliveryItemTypeType,
  PenseroDeliveryRole,
  type PenseroDeliveryRole as PenseroDeliveryRoleType,
  PenseroInteractionKind,
  type PenseroInteractionRef,
  type PenseroPullRequestRef,
} from "./delivery-contract";

const INTERACTION_URL_RE = /^\/interactions\/([a-z_]+)\/(\d+)\/?$/;

const TICKET_URL_RE = /^\/ticketing\/ticket\/(\d+)\/?$/;

const REVIEW_PULL_REQUEST_RE =
  /pull_request:\s+([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)/;

const CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const FULL_NAME_RE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/;

const REVIEW_CAPABLE_RAW_ITEM_TYPE_RE = /^pull_request.*review/i;

export function classifyDeliveryItemType(
  rawItemType: string
): PenseroDeliveryItemTypeType {
  const known: readonly string[] = Object.values(PenseroDeliveryItemType);
  return known.includes(rawItemType) &&
    rawItemType !== PenseroDeliveryItemType.Other
    ? (rawItemType as PenseroDeliveryItemTypeType)
    : PenseroDeliveryItemType.Other;
}

export function classifyDeliveryRole(rawRole: string): PenseroDeliveryRoleType {
  const known: readonly string[] = Object.values(PenseroDeliveryRole);
  return known.includes(rawRole) && rawRole !== PenseroDeliveryRole.Other
    ? (rawRole as PenseroDeliveryRoleType)
    : PenseroDeliveryRole.Other;
}

export function parseInteractionUrl(
  url: string | null | undefined
): PenseroInteractionRef | null {
  if (!url) {
    return null;
  }
  const interaction = INTERACTION_URL_RE.exec(url);
  if (interaction && interaction[1] === PenseroInteractionKind.PullRequest) {
    return { kind: PenseroInteractionKind.PullRequest, id: interaction[2] };
  }
  const ticket = TICKET_URL_RE.exec(url);
  if (ticket) {
    return { kind: PenseroInteractionKind.Ticket, id: ticket[1] };
  }
  return null;
}

export function parseReviewPullRequestRef(
  title: string
): PenseroPullRequestRef | null {
  const match = REVIEW_PULL_REQUEST_RE.exec(title);
  if (!match) {
    return null;
  }
  const number = Number.parseInt(match[3], 10);
  if (!Number.isSafeInteger(number) || number <= 0) {
    return null;
  }
  return {
    owner: match[1].toLowerCase(),
    repo: match[2].toLowerCase(),
    number,
  };
}

export function mayCarryPullRequestReference(
  itemType: PenseroDeliveryItemTypeType,
  rawItemType: string
): boolean {
  if (itemType === PenseroDeliveryItemType.PullRequestReview) {
    return true;
  }
  if (itemType !== PenseroDeliveryItemType.Other) {
    return false;
  }
  return REVIEW_CAPABLE_RAW_ITEM_TYPE_RE.test(rawItemType.trim());
}

export function pullRequestRefFullName(ref: PenseroPullRequestRef): string {
  return `${ref.owner}/${ref.repo}`;
}

export function samePullRequestRef(
  left: PenseroPullRequestRef,
  right: PenseroPullRequestRef
): boolean {
  return (
    left.owner === right.owner &&
    left.repo === right.repo &&
    left.number === right.number
  );
}

export function parseCalendarDate(value: string): string | null {
  const match = CALENDAR_DATE_RE.exec(value);
  if (!match) {
    return null;
  }
  const [year, month, day] = [match[1], match[2], match[3]].map((part) =>
    Number.parseInt(part, 10)
  );
  const asUtc = new Date(Date.UTC(year, month - 1, day));
  const roundTrips =
    asUtc.getUTCFullYear() === year &&
    asUtc.getUTCMonth() === month - 1 &&
    asUtc.getUTCDate() === day;
  return roundTrips ? value : null;
}

export function normalizePersonEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isMeasurablePoints(points: number): boolean {
  return Number.isFinite(points) && points >= 0;
}

export const MAX_STORABLE_DELIVERY_POINTS = 99_999_999.9999;

export const DELIVERY_POINTS_SCALE = 4;

export function isStorablePoints(points: number): boolean {
  if (points > MAX_STORABLE_DELIVERY_POINTS) {
    return false;
  }
  return Number(points.toFixed(DELIVERY_POINTS_SCALE)) === points;
}

export function parsePullRequestRefFullName(
  fullName: string,
  number: number
): PenseroPullRequestRef | null {
  const match = FULL_NAME_RE.exec(fullName);
  if (!(match && Number.isSafeInteger(number)) || number <= 0) {
    return null;
  }
  return {
    owner: match[1].toLowerCase(),
    repo: match[2].toLowerCase(),
    number,
  };
}
