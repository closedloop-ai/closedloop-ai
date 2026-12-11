import { createHash } from "node:crypto";
import {
  StsCallerRefusal,
  verifyStsCallerIdentity,
} from "@repo/http-service/sts-caller-identity";
import { DOC_SYNC_CALLBACK_AUDIENCE } from "@repo/realtime-contract/doc-sync-internal";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";

export const DocSyncCallerRefusal = {
  ...StsCallerRefusal,
  BodyHashMismatch: "body_hash_mismatch",
} as const;
export type DocSyncCallerRefusal =
  (typeof DocSyncCallerRefusal)[keyof typeof DocSyncCallerRefusal];

export type DocSyncCallerVerdict =
  | { ok: true }
  | { ok: false; reason: DocSyncCallerRefusal };

export async function verifyDocSyncCaller(
  request: Request,
  rawBody: Uint8Array,
  {
    roleArn,
    fetch = globalThis.fetch,
  }: { roleArn: string; fetch?: typeof globalThis.fetch }
): Promise<DocSyncCallerVerdict> {
  const { headers } = request;
  if (headers.get(StsCallerHeader.Audience) !== DOC_SYNC_CALLBACK_AUDIENCE) {
    return { ok: false, reason: DocSyncCallerRefusal.WrongAudience };
  }
  const bodySha256 = createHash("sha256").update(rawBody).digest("hex");
  if (headers.get(StsCallerHeader.BodySha256) !== bodySha256) {
    return { ok: false, reason: DocSyncCallerRefusal.BodyHashMismatch };
  }
  return await verifyStsCallerIdentity(
    headers.get(StsCallerHeader.StsUrl),
    {
      [StsCallerHeader.Audience]: DOC_SYNC_CALLBACK_AUDIENCE,
      [StsCallerHeader.BodySha256]: bodySha256,
    },
    { allowedRoleArns: [roleArn], fetch }
  );
}
