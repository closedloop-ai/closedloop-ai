import { resolveSessionOwner, type SessionOwnerSubject } from "./session-owner";

export function sessionNameIsEditableBy(
  session: SessionRenameSubject,
  viewerUserId: string | undefined
): boolean {
  const owner = resolveSessionOwner(session);
  if (viewerUserId === undefined || owner?.id === undefined) {
    return false;
  }
  return owner.id === viewerUserId;
}

export type SessionRenameSubject = SessionOwnerSubject<{ id?: string }>;
