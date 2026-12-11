"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { InlineNameCell } from "@repo/design-system/components/ui/inline-name-cell";
import type { ReactNode } from "react";
import {
  useSessionRenameOwnerGate,
  useSessionRenamePreconditions,
} from "../../hooks/use-session-rename-affordance";

export function SessionNameHeading({
  session,
  title,
}: Readonly<{
  session: AgentSessionDetail;
  title: string;
}>) {
  const ready = useSessionRenamePreconditions(session.id);
  const heading = <SessionTitleText>{title}</SessionTitleText>;
  if (!(ready && session.name)) {
    return heading;
  }
  return <EditableSessionNameHeading name={session.name} session={session} />;
}

function EditableSessionNameHeading({
  name,
  session,
}: Readonly<{ name: string; session: AgentSessionDetail }>) {
  const { canRename, rename } = useSessionRenameOwnerGate(
    session,
    ArtifactStatusEditSurface.Detail
  );
  if (!canRename) {
    return <SessionTitleText>{name}</SessionTitleText>;
  }
  return (
    <SessionTitleText>
      <InlineNameCell
        className={TITLE_TYPE}
        label={`Edit session name for ${name}`}
        onCommit={(next, expectedName, recoverableErrorOwner) =>
          rename.mutateAsync({
            sessionId: session.id,
            name: next,
            expectedName,
            ...(recoverableErrorOwner ? { recoverableErrorOwner } : {}),
          })
        }
        retainRejectedDraft
        saveErrorMessage={INLINE_EDIT_SAVE_ERROR_MESSAGE}
        value={name}
      />
    </SessionTitleText>
  );
}

const TITLE_TYPE = "font-semibold text-2xl tracking-tight";

function SessionTitleText({ children }: Readonly<{ children: ReactNode }>) {
  return <h1 className={TITLE_TYPE}>{children}</h1>;
}
