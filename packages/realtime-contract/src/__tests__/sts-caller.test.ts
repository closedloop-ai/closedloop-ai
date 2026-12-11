import { describe, expect, it } from "vitest";
import { assumedRoleArnPrefix, callerAssumedRolePrefix } from "../sts-caller";

describe("assumedRoleArnPrefix", () => {
  it("names the role's STS sessions, without the role's path", () => {
    expect(
      assumedRoleArnPrefix("arn:aws:iam::123456789012:role/service/doc-sync")
    ).toBe("arn:aws:sts::123456789012:assumed-role/doc-sync/");
  });

  it.each([
    "arn:aws:iam::123456789012:role/doc-sync/",
    "arn:aws:iam::123456789012:user/doc-sync",
    "arn:aws:sts::123456789012:assumed-role/doc-sync/session",
  ])("is undefined for %s", (roleArn) => {
    expect(assumedRoleArnPrefix(roleArn)).toBeUndefined();
  });
});

describe("callerAssumedRolePrefix", () => {
  it("normalises a session's ARN to its role's, as assumedRoleArnPrefix names it", () => {
    expect(
      callerAssumedRolePrefix(
        "arn:aws:sts::123456789012:assumed-role/api-ecs-task/0a1b2c3d4e5f"
      )
    ).toBe(
      assumedRoleArnPrefix("arn:aws:iam::123456789012:role/ecs/api-ecs-task")
    );
  });

  it.each([
    ["no session name", "arn:aws:sts::123456789012:assumed-role/api-ecs-task/"],
    ["a role ARN", "arn:aws:iam::123456789012:role/api-ecs-task"],
    ["an IAM user", "arn:aws:iam::123456789012:user/api-ecs-task"],
    ["a federated user", "arn:aws:sts::123456789012:federated-user/api"],
    [
      "a session name with a slash",
      "arn:aws:sts::123456789012:assumed-role/api-ecs-task/a/b",
    ],
    [
      "another resource type",
      "arn:aws:sts::123456789012:assumed-role-x/api-ecs-task/s",
    ],
  ])("is undefined for %s", (_label, callerArn) => {
    expect(callerAssumedRolePrefix(callerArn)).toBeUndefined();
  });
});
