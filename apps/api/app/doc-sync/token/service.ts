import { Result, Status } from "@repo/api/src/types/result";
import type { User } from "@repo/api/src/types/user";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import {
  generateDocumentRoomId,
  parseDocumentRoomId,
} from "@repo/realtime-contract/document-room";
import { GrantAccess } from "@repo/realtime-contract/grants";
import {
  DocSyncFirstOpenSeed,
  type IssuedRealtimeToken,
} from "@repo/realtime-contract/protocol";
import {
  issueRealtimeToken,
  type RealtimeTokenIssueOptions,
} from "@repo/realtime-contract/token";
import { documentService } from "../../documents/document-service";
import { organizationsService } from "../../organizations/service";
import { usersService } from "../../users/service";
import {
  FirstOpenSeedOutcome,
  seedLatestVersionOnFirstOpen,
} from "../internal/first-open-seed";
import { DocSyncTokenErrorCode } from "./doc-sync-token-contract";

export type DocSyncTokenFailure =
  | {
      status: typeof Status.BadRequest;
      code: typeof DocSyncTokenErrorCode.InvalidRoom;
    }
  | { status: typeof Status.Forbidden }
  | {
      status: typeof Status.NotFound;
      code: typeof DocSyncTokenErrorCode.DocumentNotFound;
    };

export type IssuedDocSyncToken = {
  issued: IssuedRealtimeToken;
  slug: string;
  firstOpenSeed?: DocSyncFirstOpenSeed;
};

export const docSyncTokenService = {
  issueToken,
};

async function issueToken({
  user,
  room,
  signing,
}: {
  user: Pick<User, "id" | "organizationId">;
  room: string;
  signing: RealtimeTokenIssueOptions;
}): Promise<Result<IssuedDocSyncToken, DocSyncTokenFailure>> {
  const parsed = parseRoomOrNull(room);
  if (parsed === null) {
    return Result.err(INVALID_ROOM);
  }
  if (parsed.organizationId !== user.organizationId) {
    return Result.err({ status: Status.Forbidden });
  }
  const { slug } = parsed;
  if (room !== generateDocumentRoomId(user.organizationId, slug)) {
    return Result.err(INVALID_ROOM);
  }
  const stored = await documentService.findCanonicalSlugAndId(
    slug,
    user.organizationId
  );
  if (stored === null) {
    return Result.err({
      status: Status.NotFound,
      code: DocSyncTokenErrorCode.DocumentNotFound,
    });
  }
  if (stored.slug !== slug) {
    return Result.err(INVALID_ROOM);
  }
  const issued = await issueRealtimeToken(
    {
      sub: user.id,
      org: user.organizationId,
      grants: [
        {
          pattern: formatChannelAddress(
            ChannelKind.Document,
            user.organizationId,
            [slug]
          ),
          access: GrantAccess.Write,
        },
      ],
    },
    signing
  );
  if (!(await hasLiveAccess(user))) {
    return Result.err({ status: Status.Forbidden });
  }
  const seed = await seedLatestVersionOnFirstOpen({
    organizationId: user.organizationId,
    slug,
    documentId: stored.id,
  });
  if (seed === FirstOpenSeedOutcome.Unconfirmed) {
    return Result.ok({
      issued,
      slug,
      firstOpenSeed: DocSyncFirstOpenSeed.Unconfirmed,
    });
  }
  return Result.ok({ issued, slug });
}

const INVALID_ROOM: DocSyncTokenFailure = {
  status: Status.BadRequest,
  code: DocSyncTokenErrorCode.InvalidRoom,
};

function parseRoomOrNull(
  room: string
): { organizationId: string; slug: string } | null {
  try {
    return parseDocumentRoomId(room);
  } catch {
    return null;
  }
}

async function hasLiveAccess(
  user: Pick<User, "id" | "organizationId">
): Promise<boolean> {
  const [row, organizationActive] = await Promise.all([
    usersService.findById(user.id, user.organizationId),
    organizationsService.isActive(user.organizationId),
  ]);
  return row?.active === true && organizationActive;
}
