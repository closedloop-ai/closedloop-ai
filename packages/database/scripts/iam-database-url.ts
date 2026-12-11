import { Signer } from "@aws-sdk/rds-signer";
import { createRdsCredentialsProvider } from "../aws-credentials";
import { addSchemaToUrl } from "../schema-utils";

const DEFAULT_PGPORT = "5432";

export type IamAuthConfig = {
  roleArn: string | undefined;
  region: string;
  host: string;
  port: string;
  user: string;
  database: string;
};

export function readIamAuthConfig(
  env: NodeJS.ProcessEnv
): IamAuthConfig | null {
  const {
    AWS_ROLE_ARN,
    AWS_REGION,
    PGHOST,
    PGUSER,
    MIGRATE_PGUSER,
    PGDATABASE,
    PGPORT = DEFAULT_PGPORT,
  } = env;
  const user = MIGRATE_PGUSER || PGUSER;

  if (!(AWS_REGION && PGHOST && user && PGDATABASE)) {
    return null;
  }

  return {
    roleArn: AWS_ROLE_ARN,
    region: AWS_REGION,
    host: PGHOST,
    port: PGPORT,
    user,
    database: PGDATABASE,
  };
}

export function createSchemaUrlMinter(
  config: IamAuthConfig
): (schema: string | null) => Promise<string> {
  const signer = new Signer({
    hostname: config.host,
    port: Number(config.port),
    username: config.user,
    region: config.region,
    credentials: createRdsCredentialsProvider({
      roleArn: config.roleArn,
      region: config.region,
      minRemainingMs: RDS_AUTH_TOKEN_LIFETIME_MS,
    }),
  });

  return async (schema: string | null): Promise<string> => {
    const freshToken = await signer.getAuthToken();
    const schemaUrl = `postgresql://${config.user}:${encodeURIComponent(freshToken)}@${config.host}:${config.port}/${config.database}?sslmode=require`;
    return addSchemaToUrl(schemaUrl, schema);
  };
}

const RDS_AUTH_TOKEN_LIFETIME_MS = 15 * 60 * 1000;
