import {
  DeregisterTargetsCommand,
  ElasticLoadBalancingV2Client,
  RegisterTargetsCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOwnerTargets, ecsTaskAddress } from "../spike/owner-targets";

const ARNS = ["arn:tg:slot-0", "arn:tg:slot-1"];
const ADDRESS = { ip: "10.1.2.3", port: 3050 };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("owner targets", () => {
  it("builds its own regional ELB client when none is injected", async () => {
    const send = vi
      .spyOn(ElasticLoadBalancingV2Client.prototype, "send")
      .mockImplementation(() => Promise.resolve({}) as never);
    const targets = createOwnerTargets(
      { region: "eu-west-1", targetGroupArns: ARNS },
      { address: () => Promise.resolve(ADDRESS) }
    );

    await targets.join(0);

    expect(send).toHaveBeenCalledTimes(1);
    const client = send.mock.contexts[0];
    expect(await client?.config.region()).toBe("eu-west-1");
    const [command] = send.mock.calls[0] ?? [];
    expect(command).toBeInstanceOf(RegisterTargetsCommand);
  });

  it("registers this task's address in the slot's own target group", async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const targets = createOwnerTargets(
      { region: "us-east-1", targetGroupArns: ARNS },
      { address: () => Promise.resolve(ADDRESS), api: { send } as never }
    );

    await targets.join(1);

    const [command] = send.mock.calls[0] ?? [];
    expect(command).toBeInstanceOf(RegisterTargetsCommand);
    expect((command as RegisterTargetsCommand).input).toEqual({
      TargetGroupArn: "arn:tg:slot-1",
      Targets: [{ Id: "10.1.2.3", Port: 3050 }],
    });
  });

  it("deregisters the address it registered, without reading the task metadata again", async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const address = vi.fn(() => Promise.resolve(ADDRESS));
    const targets = createOwnerTargets(
      { region: "us-east-1", targetGroupArns: ARNS },
      { address, api: { send } as never }
    );
    await targets.join(0);

    await targets.leave(0);

    expect(address).toHaveBeenCalledTimes(1);
    const [command] = send.mock.calls[1] ?? [];
    expect(command).toBeInstanceOf(DeregisterTargetsCommand);
    expect((command as DeregisterTargetsCommand).input).toEqual({
      TargetGroupArn: "arn:tg:slot-0",
      Targets: [{ Id: "10.1.2.3", Port: 3050 }],
    });
  });

  it("deregisters nothing when it never joined", async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const targets = createOwnerTargets(
      { region: "us-east-1", targetGroupArns: ARNS },
      { address: () => Promise.resolve(ADDRESS), api: { send } as never }
    );

    await targets.leave(0);

    expect(send).not.toHaveBeenCalled();
  });
});

describe("ecsTaskAddress", () => {
  const metadata = {
    Containers: [{ Networks: [{ IPv4Addresses: ["10.9.8.7"] }] }],
  };

  it("reads the private address from the task metadata endpoint", async () => {
    const fetchTask = vi.fn(() => Promise.resolve(Response.json(metadata)));

    const address = await ecsTaskAddress(3050, {
      metadataUri: "http://169.254.170.2/v4/abc",
      fetch: fetchTask,
    });

    expect(address).toEqual({ ip: "10.9.8.7", port: 3050 });
    expect(fetchTask).toHaveBeenCalledWith("http://169.254.170.2/v4/abc/task");
  });

  it("refuses to guess an address off ECS", async () => {
    await expect(
      ecsTaskAddress(3050, { metadataUri: undefined })
    ).rejects.toThrow("ECS_CONTAINER_METADATA_URI_V4");
  });

  it("fetches the task metadata with the global fetch when none is injected", async () => {
    const globalFetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(Response.json(metadata)));

    const address = await ecsTaskAddress(3050, {
      metadataUri: "http://169.254.170.2/v4/abc",
    });

    expect(address).toEqual({ ip: "10.9.8.7", port: 3050 });
    expect(globalFetch).toHaveBeenCalledWith(
      "http://169.254.170.2/v4/abc/task"
    );
  });

  it("refuses a task whose first network lists no IPv4 address", async () => {
    const empty = {
      Containers: [{ Networks: [{ IPv4Addresses: [] }] }],
    };

    await expect(
      ecsTaskAddress(3050, {
        metadataUri: "http://169.254.170.2/v4/abc",
        fetch: () => Promise.resolve(Response.json(empty)),
      })
    ).rejects.toThrow("The task metadata names no IPv4 address");
  });
});
