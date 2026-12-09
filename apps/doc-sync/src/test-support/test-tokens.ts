import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import type { GrantAccess } from "@repo/realtime-contract/grants";
import type { IssuedRealtimeToken } from "@repo/realtime-contract/protocol";
import {
  issueRealtimeToken,
  type RealtimeTokenInput,
  type RealtimeTokenPublicKeys,
} from "@repo/realtime-contract/token";

export const ORG = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
export const OTHER_ORG = "0190a1b2-c3d4-7e5f-8a9b-9c1d2e3f4a5b";
export const SLUG = "PLN-1";
export const USER_ID = "user-1";
export const DOCUMENT_NAME = generateDocumentRoomId(ORG, SLUG);

const KID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
const KEY_PAIR = generateKeyPairSync("rsa", { modulusLength: 2048 });

export const PUBLIC_KEYS: RealtimeTokenPublicKeys = new Map([
  [KID, KEY_PAIR.publicKey],
]);

export function signToken(
  input: RealtimeTokenInput,
  privateKey: KeyObject = KEY_PAIR.privateKey
): Promise<string> {
  return issueToken(input, privateKey).then((issued) => issued.token);
}

export function documentToken(
  access: GrantAccess,
  scope: { org?: string; slug?: string } = {}
): Promise<string> {
  return issueDocumentToken(access, scope).then((issued) => issued.token);
}

export function issueDocumentToken(
  access: GrantAccess,
  { org = ORG, slug = SLUG }: { org?: string; slug?: string } = {}
): Promise<IssuedRealtimeToken> {
  return issueToken(
    {
      sub: USER_ID,
      org,
      grants: [
        {
          pattern: formatChannelAddress(ChannelKind.Document, org, [slug]),
          access,
        },
      ],
    },
    KEY_PAIR.privateKey
  );
}

function issueToken(
  input: RealtimeTokenInput,
  privateKey: KeyObject
): Promise<IssuedRealtimeToken> {
  return issueRealtimeToken(input, {
    signer: {
      kid: KID,
      sign: (signingInput) =>
        Promise.resolve(sign("sha256", signingInput, privateKey)),
    },
  });
}
