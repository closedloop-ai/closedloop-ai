import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";

export type SessionOwnerSubject<Person> = {
  assignee?: Person | null;
  user?: Person | null;
};

export function resolveSessionOwner<Person>(
  subject: SessionOwnerSubject<Person>
): Person | null {
  return subject.assignee === undefined
    ? (subject.user ?? null)
    : subject.assignee;
}

export function sessionRowOwnerSubject(
  row: SessionTableRow
): SessionOwnerSubject<NonNullable<SessionTableRow["owner"]>> {
  return { assignee: row.owner, user: row.user };
}

export function sessionRowOwner(
  row: SessionTableRow
): NonNullable<SessionTableRow["owner"]> | null {
  return resolveSessionOwner(sessionRowOwnerSubject(row));
}
