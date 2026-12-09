import type { S3ClientConfig } from "@aws-sdk/client-s3";
import type { BoundedRequestHandlerConfig } from "./request-handler";

type CredentialsProvider = S3ClientConfig["credentials"];

let _credentials: CredentialsProvider;

export function getAwsCredentials(): CredentialsProvider {
  const roleArn = process.env.AWS_ROLE_ARN;
  if (!roleArn) {
    return undefined;
  }

  if (!_credentials) {
    _credentials = vercelOidcRoleCredentials(roleArn);
  }

  return _credentials;
}

export function vercelOidcRoleCredentials(
  roleArn: string,
  requestHandler?: BoundedRequestHandlerConfig
): NonNullable<CredentialsProvider> {
  const { awsCredentialsProvider } = require("@vercel/functions/oidc") as {
    awsCredentialsProvider: (opts: {
      roleArn: string;
      clientConfig?: {
        region: string;
        requestHandler?: BoundedRequestHandlerConfig;
      };
    }) => NonNullable<CredentialsProvider>;
  };

  return awsCredentialsProvider({
    roleArn,
    clientConfig: {
      region: process.env.AWS_REGION ?? "us-east-1",
      ...(requestHandler && { requestHandler }),
    },
  });
}
