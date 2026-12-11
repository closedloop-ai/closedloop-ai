import {
  type DocsHelpGetPageRequest,
  type DocsHelpGetPageResult,
  DocsHelpIpcChannel,
  type DocsHelpNavResult,
  type DocsHelpSearchRequest,
  type DocsHelpSearchResult,
  type DocsHelpStatus,
} from "../../shared/docs-help-contract.js";
import type { DocsHelpService } from "../docs-help/docs-bundle.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: DocsHelpIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type DocsHelpIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  docsHelp: DocsHelpService;
};

function readSearchRequest(raw: unknown): DocsHelpSearchRequest {
  const payload = (raw && typeof raw === "object" ? raw : {}) as {
    query?: unknown;
    limit?: unknown;
  };
  const query = typeof payload.query === "string" ? payload.query : "";
  const limit =
    typeof payload.limit === "number" && Number.isFinite(payload.limit)
      ? payload.limit
      : undefined;
  return { query, ...(limit === undefined ? {} : { limit }) };
}

function readGetPageRequest(raw: unknown): DocsHelpGetPageRequest {
  const payload = (raw && typeof raw === "object" ? raw : {}) as {
    path?: unknown;
  };
  const path = typeof payload.path === "string" ? payload.path : "";
  return { path };
}

export function registerDocsHelpIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: DocsHelpIpcDeps
): void {
  ipcMainLike.handle(
    DocsHelpIpcChannel.Search,
    (event, rawPayload): DocsHelpSearchResult => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      const { query, limit } = readSearchRequest(rawPayload);
      return deps.docsHelp.search(query, limit);
    }
  );
  ipcMainLike.handle(
    DocsHelpIpcChannel.GetPage,
    (event, rawPayload): DocsHelpGetPageResult => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      const { path } = readGetPageRequest(rawPayload);
      return deps.docsHelp.getPage(path);
    }
  );
  ipcMainLike.handle(DocsHelpIpcChannel.Status, (event): DocsHelpStatus => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return deps.docsHelp.status();
  });
  ipcMainLike.handle(DocsHelpIpcChannel.Nav, (event): DocsHelpNavResult => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return deps.docsHelp.nav();
  });
}
