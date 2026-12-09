import {
  DeregisterTargetsCommand,
  ElasticLoadBalancingV2Client,
  RegisterTargetsCommand,
} from "@aws-sdk/client-elastic-load-balancing-v2";
import { z } from "zod";
import type { OwnerTargets } from "./owner-slots";
import type { DocSyncOwnerRoutingConfig } from "./spike-env";

export type TargetGroupApi = Pick<ElasticLoadBalancingV2Client, "send">;

export type OwnerTargetsDeps = {
  address: () => Promise<{ ip: string; port: number }>;
  api?: TargetGroupApi;
};

export function createOwnerTargets(
  config: DocSyncOwnerRoutingConfig,
  deps: OwnerTargetsDeps
): OwnerTargets {
  const api =
    deps.api ?? new ElasticLoadBalancingV2Client({ region: config.region });
  let registered: { ip: string; port: number } | undefined;
  const target = (
    slot: number,
    { ip, port }: { ip: string; port: number }
  ) => ({
    TargetGroupArn: config.targetGroupArns[slot],
    Targets: [{ Id: ip, Port: port }],
  });
  return {
    async join(slot) {
      const address = await deps.address();
      await api.send(new RegisterTargetsCommand(target(slot, address)));
      registered = address;
    },
    async leave(slot) {
      if (registered === undefined) {
        return;
      }
      await api.send(new DeregisterTargetsCommand(target(slot, registered)));
    },
  };
}

const taskMetadataSchema = z.object({
  Containers: z
    .array(
      z.object({
        Networks: z.array(z.object({ IPv4Addresses: z.array(z.string()) })),
      })
    )
    .min(1),
});

export async function ecsTaskAddress(
  port: number,
  deps: { metadataUri: string | undefined; fetch?: typeof fetch }
): Promise<{ ip: string; port: number }> {
  if (deps.metadataUri === undefined) {
    throw new Error("ECS_CONTAINER_METADATA_URI_V4 is not set");
  }
  const response = await (deps.fetch ?? fetch)(`${deps.metadataUri}/task`);
  const task = taskMetadataSchema.parse(await response.json());
  const ip = task.Containers[0]?.Networks[0]?.IPv4Addresses[0];
  if (ip === undefined) {
    throw new Error("The task metadata names no IPv4 address");
  }
  return { ip, port };
}
