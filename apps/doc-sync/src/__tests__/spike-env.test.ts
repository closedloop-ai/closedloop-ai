import { describe, expect, it } from "vitest";
import { DocSyncSpikeArm, spikeEnvSchema } from "../spike/spike-env";

const URL = "rediss://cache.example:6379";
const IAM = {
  DOC_SYNC_REDIS_IAM_CACHE_NAME: "example-stage-realtime-cache",
  DOC_SYNC_REDIS_IAM_USER_ID: "example-stage-realtime-2",
  AWS_REGION: "us-east-1",
};

function issuesOf(source: Record<string, string>): string[] {
  const parsed = spikeEnvSchema.safeParse(source);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => issue.message);
}

describe("spikeEnvSchema", () => {
  it("is off when nothing is set, so a service that sets nothing is unchanged", () => {
    expect(spikeEnvSchema.parse({})).toEqual({ arm: DocSyncSpikeArm.Off });
    expect(spikeEnvSchema.parse({ DOC_SYNC_SPIKE_ARM: " " })).toEqual({
      arm: DocSyncSpikeArm.Off,
    });
  });

  it("refuses an arm it does not know rather than running a default", () => {
    expect(issuesOf({ DOC_SYNC_SPIKE_ARM: "b" })).not.toEqual([]);
  });

  it("reads arm a's bus with IAM auth, which needs a TLS URL and a region", () => {
    expect(
      spikeEnvSchema.parse({
        DOC_SYNC_SPIKE_ARM: "a",
        DOC_SYNC_REDIS_URL: URL,
        ...IAM,
      })
    ).toEqual({
      arm: DocSyncSpikeArm.OptionA,
      redisBus: {
        url: URL,
        iam: {
          cacheName: "example-stage-realtime-cache",
          userId: "example-stage-realtime-2",
          region: "us-east-1",
        },
      },
    });
    expect(
      issuesOf({
        DOC_SYNC_SPIKE_ARM: "a",
        DOC_SYNC_REDIS_URL: "redis://cache.example:6379",
        ...IAM,
      })
    ).toEqual([
      "DOC_SYNC_REDIS_URL must be rediss:// when Redis IAM auth is configured",
    ]);
    expect(
      issuesOf({
        DOC_SYNC_SPIKE_ARM: "a",
        DOC_SYNC_REDIS_URL: URL,
        DOC_SYNC_REDIS_IAM_USER_ID: "u",
      })
    ).toEqual([
      "DOC_SYNC_REDIS_IAM_CACHE_NAME is required once Redis IAM auth is configured",
      "AWS_REGION is required once Redis IAM auth is configured",
    ]);
  });

  it("connects arm a with the URL alone when no IAM key is set, as locally", () => {
    expect(
      spikeEnvSchema.parse({
        DOC_SYNC_SPIKE_ARM: "a",
        DOC_SYNC_REDIS_URL: "redis://127.0.0.1:6379",
      })
    ).toEqual({
      arm: DocSyncSpikeArm.OptionA,
      redisBus: { url: "redis://127.0.0.1:6379" },
    });
  });

  it("requires arm a's URL", () => {
    expect(issuesOf({ DOC_SYNC_SPIKE_ARM: "a" })).toEqual([
      "DOC_SYNC_REDIS_URL is required for arm a",
    ]);
  });

  it("takes arm b2's slot count from its target group list", () => {
    expect(
      spikeEnvSchema.parse({
        DOC_SYNC_SPIKE_ARM: "b2",
        DOC_SYNC_OWNER_TARGET_GROUP_ARNS: " arn:tg:0 ,arn:tg:1,, arn:tg:2",
        AWS_REGION: "us-east-1",
      })
    ).toEqual({
      arm: DocSyncSpikeArm.OptionB2,
      ownerRouting: {
        region: "us-east-1",
        targetGroupArns: ["arn:tg:0", "arn:tg:1", "arn:tg:2"],
      },
    });
  });

  it("requires arm b2's target groups and region", () => {
    expect(issuesOf({ DOC_SYNC_SPIKE_ARM: "b2" })).toEqual([
      "DOC_SYNC_OWNER_TARGET_GROUP_ARNS is required for arm b2",
      "AWS_REGION is required for arm b2",
    ]);
  });
});
