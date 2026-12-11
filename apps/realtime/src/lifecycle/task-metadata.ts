import { DescribeTasksCommand, ECSClient } from "@aws-sdk/client-ecs";
import { withDeadline } from "@repo/http-service/deadline";
import { log } from "@repo/observability/log";
import { z } from "zod";

export type EcsTask = { cluster: string; taskArn: string };

export type DescribeDesiredStatus = (
  task: EcsTask,
  signal: AbortSignal
) => Promise<string>;

export type TaskStoppingWatchOptions = {
  metadataUri: string;
  onStopping: () => void;
  fetch?: typeof fetch;
  describeDesiredStatus?: DescribeDesiredStatus;
  intervalMs?: number;
};

export function watchTaskStopping(
  options: TaskStoppingWatchOptions
): () => void {
  const fetchTask = options.fetch ?? fetch;
  const describeDesiredStatus =
    options.describeDesiredStatus ?? createEcsDescribeDesiredStatus();
  const taskUrl = `${options.metadataUri.replace(TRAILING_SLASHES, "")}/task`;
  const intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
  let task: EcsTask | undefined;
  let failing = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    stopped = true;
    clearTimeout(timer);
  };

  const schedule = () => {
    if (stopped) {
      return;
    }
    timer = setTimeout(poll, failing ? 2 * intervalMs : intervalMs);
    timer.unref();
  };

  const poll = async () => {
    try {
      task ??= await readTask(fetchTask, taskUrl);
      const desiredStatus = await withDeadline(
        describeDesiredStatus(task, AbortSignal.timeout(POLL_TIMEOUT_MS)),
        POLL_TIMEOUT_MS
      );
      failing = false;
      if (desiredStatus === DESIRED_STATUS_STOPPED && !stopped) {
        stop();
        options.onStopping();
        return;
      }
    } catch (error) {
      if (!failing) {
        log.warn("Realtime could not read ECS task metadata", {
          event: TASK_METADATA_FAILED_EVENT,
          error: error instanceof Error ? error.message : typeof error,
        });
      }
      failing = true;
    }
    schedule();
  };

  schedule();
  return stop;
}

async function readTask(
  fetchTask: typeof fetch,
  taskUrl: string
): Promise<EcsTask> {
  const response = await fetchTask(taskUrl, {
    signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`task metadata answered ${response.status}`);
  }
  const task = TASK_METADATA.parse(await response.json());
  return { cluster: task.Cluster, taskArn: task.TaskARN };
}

function createEcsDescribeDesiredStatus(): DescribeDesiredStatus {
  let client: ECSClient | undefined;
  return async (task, signal) => {
    const region = ARN_REGION.exec(task.taskArn)?.[1];
    if (region === undefined) {
      throw new Error("task metadata TaskARN is not an ECS task ARN");
    }
    client ??= new ECSClient({ region, maxAttempts: 1 });
    const answer = await client.send(
      new DescribeTasksCommand({
        cluster: task.cluster,
        tasks: [task.taskArn],
      }),
      { abortSignal: signal }
    );
    const desiredStatus = answer.tasks?.[0]?.desiredStatus;
    if (desiredStatus === undefined) {
      throw new Error(
        `DescribeTasks returned no task: ${answer.failures?.[0]?.reason ?? "no reason given"}`
      );
    }
    return desiredStatus;
  };
}

const TASK_METADATA = z.object({
  Cluster: z.string().min(1),
  TaskARN: z.string().min(1),
});
const DESIRED_STATUS_STOPPED = "STOPPED";
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 1500;
const TRAILING_SLASHES = /\/+$/;
const ARN_REGION = /^arn:[^:]+:ecs:([^:]+):/;

export const TASK_METADATA_FAILED_EVENT = "realtime.task_metadata_failed";
