import type { PickedDirectory } from "@repo/app/shared/components/directory-scope-list-with-add";
import type { DirectoryScopePickPayload } from "../../../shared/directory-scope-ipc-channel";
import type { DesktopApi } from "../../types/desktop-api";

export function createDesktopPickDirectory(
  desktopApi: Pick<DesktopApi, "pickDirectoryScopeEntry">
): () => Promise<PickedDirectory | null> {
  return async () => {
    const payload = await desktopApi.pickDirectoryScopeEntry();
    return payload === null ? null : toPickedDirectory(payload);
  };
}

function toPickedDirectory(
  payload: DirectoryScopePickPayload
): PickedDirectory {
  return {
    id: payload.path,
    label: payload.label,
    tccProtected: payload.tccProtected,
    unreadable: payload.unreadable,
  };
}
