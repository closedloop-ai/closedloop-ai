import { createHash, sign } from "node:crypto";
import {
  KMSClient,
  MessageType,
  SignCommand,
  SigningAlgorithmSpec,
} from "@aws-sdk/client-kms";
import { vercelOidcRoleCredentials } from "@repo/aws/credentials";
import {
  boundedRequestHandler,
  CONTROL_PLANE_BOUNDS,
} from "@repo/aws/request-handler";
import { setAppSpanAttributes } from "@repo/observability/tracing/spans";
import type {
  RealtimeTokenIssueOptions,
  RealtimeTokenKmsKey,
  RealtimeTokenLocalKey,
  RealtimeTokenSigner,
} from "@repo/realtime-contract/token";
import { env, runsOnEcs } from "@/env";

export const KMS_SIGN_DURATION_ATTRIBUTE = "kms.sign.duration_ms";

export function realtimeTokenSigning(): RealtimeTokenIssueOptions | undefined {
  const kmsKey = env.REALTIME_TOKEN_KMS_KEY_ID;
  const signerRoleArn = env.REALTIME_TOKEN_SIGNER_ROLE_ARN;
  if (kmsKey !== undefined && signerRoleArn !== undefined) {
    return { signer: kmsTokenSigner(kmsKey, signerRoleArn) };
  }
  const localKey = env.REALTIME_TOKEN_LOCAL_PRIVATE_KEY;
  return localKey === undefined
    ? undefined
    : { signer: localTokenSigner(localKey) };
}

function kmsTokenSigner(
  kmsKey: RealtimeTokenKmsKey,
  signerRoleArn: string
): RealtimeTokenSigner {
  return {
    kid: kmsKey.kid,
    sign: async (signingInput) => {
      const startedAt = performance.now();
      try {
        const { Signature } = await signerClient(
          signerRoleArn,
          kmsKey.region
        ).send(
          new SignCommand({
            KeyId: kmsKey.arn,
            Message: createHash("sha256").update(signingInput).digest(),
            MessageType: MessageType.DIGEST,
            SigningAlgorithm: SigningAlgorithmSpec.RSASSA_PKCS1_V1_5_SHA_256,
          })
        );
        if (!Signature) {
          throw new Error("KMS Sign returned no signature");
        }
        return Signature;
      } finally {
        setAppSpanAttributes({
          [KMS_SIGN_DURATION_ATTRIBUTE]: performance.now() - startedAt,
        });
      }
    },
  };
}

let cachedClient:
  | { roleArn: string; region: string; onEcs: boolean; client: KMSClient }
  | undefined;

function signerClient(roleArn: string, region: string): KMSClient {
  const onEcs = runsOnEcs();
  if (
    cachedClient?.roleArn !== roleArn ||
    cachedClient.region !== region ||
    cachedClient.onEcs !== onEcs
  ) {
    const requestHandler = boundedRequestHandler(CONTROL_PLANE_BOUNDS);
    cachedClient = {
      roleArn,
      region,
      onEcs,
      client: new KMSClient({
        region,
        credentials: onEcs
          ? undefined
          : vercelOidcRoleCredentials(roleArn, requestHandler),
        requestHandler,
      }),
    };
  }
  return cachedClient.client;
}

function localTokenSigner(key: RealtimeTokenLocalKey): RealtimeTokenSigner {
  return {
    kid: key.kid,
    sign: async (signingInput) => sign("sha256", signingInput, key.privateKey),
  };
}
