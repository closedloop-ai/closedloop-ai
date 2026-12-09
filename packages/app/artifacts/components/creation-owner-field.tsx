"use client";

import type { BasicUser } from "@repo/api/src/types/user";
import {
  type CreationCustomField,
  CreationFieldPlacement,
} from "@repo/app/shared/components/artifact-creation/artifact-creation-schema";
import { CREATION_PILL_TRIGGER_CLASS } from "@repo/app/shared/components/artifact-creation/creation-field-pill";
import { transformApiUserToSelectUser } from "@repo/app/shared/lib/user-utils";
import {
  useCurrentUser,
  useOrganizationUsers,
} from "@repo/app/users/hooks/use-users";
import { useState } from "react";
import { ArtifactOwnerEditor } from "./artifact-owner-editor";

export function useCreationOwner({
  id,
  initialOwnerId = null,
  open,
}: Readonly<{
  id: string;
  initialOwnerId?: string | null;
  open: boolean;
}>): {
  ownerId: string | null;
  selectionKey: string;
  field: CreationCustomField;
  reset: () => void;
} {
  const users = useOrganizationUsers({ enabled: open });
  const currentUser = useCurrentUser({ enabled: open });
  const [pickedOwnerId, setPickedOwnerId] = useState<string | null>(
    initialOwnerId
  );
  const ownerId = pickedOwnerId ?? currentUser.data?.id ?? null;
  const launchOwnerId = initialOwnerId ?? currentUser.data?.id ?? null;
  const selectionKey =
    pickedOwnerId === null || pickedOwnerId === launchOwnerId
      ? ""
      : pickedOwnerId;
  const loading = currentUser.isPending && pickedOwnerId === null;
  const owner: BasicUser | null =
    (users.data ?? []).find((user) => user.id === ownerId) ??
    (currentUser.data?.id === ownerId ? (currentUser.data ?? null) : null);
  return {
    selectionKey,
    field: {
      id,
      kind: "custom",
      label: "Owner",
      placement: CreationFieldPlacement.Property,
      render: () => (
        <ArtifactOwnerEditor
          clearable={false}
          loading={loading}
          onSelect={(user) => {
            if (user) {
              setPickedOwnerId(user.id);
            }
          }}
          owner={owner}
          triggerClassName={CREATION_PILL_TRIGGER_CLASS}
          users={(users.data ?? []).map(transformApiUserToSelectUser)}
        />
      ),
    },
    ownerId,
    reset: () => setPickedOwnerId(initialOwnerId),
  };
}
