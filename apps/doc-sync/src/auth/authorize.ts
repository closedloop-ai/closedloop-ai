import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import {
  generateDocumentRoomId,
  parseDocumentRoomId,
} from "@repo/realtime-contract/document-room";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import { GrantAccess, matchGrant } from "@repo/realtime-contract/grants";
import type { Revocations } from "@repo/realtime-contract/revocations";
import {
  RealtimeTokenError,
  type RealtimeTokenPublicKeys,
  verifyRealtimeToken,
} from "@repo/realtime-contract/token";

export type DocSyncPrincipal = {
  userId: string;
  orgId: string;
  slug: string;
  readOnly: boolean;
  tokenIssuedAt: number;
};

export type DocSyncAuthErrorCode =
  | typeof RealtimeErrorCode.Unauthorized
  | typeof RealtimeErrorCode.TokenExpired
  | typeof RealtimeErrorCode.Forbidden;

export class DocSyncAuthError extends Error {
  readonly code: DocSyncAuthErrorCode;
  readonly reason: DocSyncAuthErrorCode;

  constructor(code: DocSyncAuthErrorCode) {
    super(code);
    this.name = "DocSyncAuthError";
    this.code = code;
    this.reason = code;
  }
}

export async function authorizeConnection(
  token: string,
  documentName: string,
  publicKeys: RealtimeTokenPublicKeys,
  revocations: Pick<Revocations, "covers">
): Promise<DocSyncPrincipal> {
  const claims = await verifiedClaims(token, publicKeys);
  const document = canonicalDocument(documentName);
  if (document === null) {
    throw new DocSyncAuthError(RealtimeErrorCode.Unauthorized);
  }
  const { address, slug } = document;
  if (!matchGrant(claims.grants, address, GrantAccess.Read, claims.org)) {
    throw new DocSyncAuthError(RealtimeErrorCode.Unauthorized);
  }
  if (revocations.covers(claims, address)) {
    throw new DocSyncAuthError(RealtimeErrorCode.Forbidden);
  }
  return {
    userId: claims.sub,
    orgId: claims.org,
    slug,
    readOnly: !matchGrant(
      claims.grants,
      address,
      GrantAccess.Write,
      claims.org
    ),
    tokenIssuedAt: claims.iat,
  };
}

async function verifiedClaims(
  token: string,
  publicKeys: RealtimeTokenPublicKeys
) {
  try {
    return await verifyRealtimeToken(token, { publicKeys });
  } catch (error) {
    throw new DocSyncAuthError(
      error instanceof RealtimeTokenError
        ? error.code
        : RealtimeErrorCode.Unauthorized
    );
  }
}

export function isCanonicalDocumentName(documentName: string): boolean {
  return canonicalDocument(documentName) !== null;
}

function canonicalDocument(
  documentName: string
): { address: string; slug: string } | null {
  try {
    const { organizationId, slug } = parseDocumentRoomId(documentName);
    if (documentName !== generateDocumentRoomId(organizationId, slug)) {
      return null;
    }
    return {
      address: formatChannelAddress(ChannelKind.Document, organizationId, [
        slug,
      ]),
      slug,
    };
  } catch {
    return null;
  }
}

export function documentChannelAddress(documentName: string): string | null {
  return canonicalDocument(documentName)?.address ?? null;
}
