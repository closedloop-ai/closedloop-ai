export const StsCallerHeader = {
  Audience: "x-closedloop-audience",
  BodySha256: "x-closedloop-body-sha256",
  StsUrl: "x-closedloop-sts-url",
} as const;
export type StsCallerHeader =
  (typeof StsCallerHeader)[keyof typeof StsCallerHeader];

export const STS_CALLER_SIGNATURE_TTL_SECONDS = 60;

export const STS_GET_CALLER_IDENTITY_QUERY = {
  Action: "GetCallerIdentity",
  Version: "2011-06-15",
} as const;

export function assumedRoleArnPrefix(roleArn: string): string | undefined {
  const match = IAM_ROLE_ARN_PARTS.exec(roleArn);
  if (match === null) {
    return;
  }
  const [, partition, account, roleName] = match;
  return `arn:${partition}:sts::${account}:assumed-role/${roleName}/`;
}

export function callerAssumedRolePrefix(callerArn: string): string | undefined {
  const match = ASSUMED_ROLE_ARN_PARTS.exec(callerArn);
  if (match === null) {
    return;
  }
  const [, partition, account, roleName] = match;
  return `arn:${partition}:sts::${account}:assumed-role/${roleName}/`;
}

const IAM_ROLE_ARN_PARTS =
  /^arn:(aws[\w-]*):iam::(\d{12}):role\/(?:[^/]+\/)*([^/]+)$/;
const ASSUMED_ROLE_ARN_PARTS =
  /^arn:(aws[\w-]*):sts::(\d{12}):assumed-role\/([^/]+)\/[^/]+$/;
