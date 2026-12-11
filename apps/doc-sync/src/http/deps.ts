import type { InternalOidcVerifier } from "@repo/http-service/internal-oidc";
import type { InternalStsVerifier } from "@repo/http-service/internal-sts";
import type { OwnersResponse } from "@repo/realtime-contract/doc-sync-internal";
import type { DocSyncConnectionControl } from "../commands/connection-control";
import type { DocSyncCommands } from "../commands/document-commands";

export type DocSyncHttpDeps = {
  verifyOidc: InternalOidcVerifier;
  verifySts?: InternalStsVerifier;
  commands: DocSyncCommands;
  connections: DocSyncConnectionControl;
  owners?: () => Promise<OwnersResponse>;
};
