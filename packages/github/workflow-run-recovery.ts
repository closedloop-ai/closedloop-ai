import "server-only";
import type { Octokit } from "@octokit/rest";
import { z } from "zod";
import { extractGitHubErrorStatus } from "./error-status";
import { UNNAMED_WORKFLOW } from "./never-scheduled-runs";

export const COMPLETED_RUN_STATUS = "completed";

const WorkflowRunStateSchema = z.object({
  status: z.string(),
  run_attempt: z.number().int().positive(),
});

export type WorkflowRunState = {
  status: string;
  runAttempt: number;
};

export async function getWorkflowRunState(
  octokit: Octokit,
  owner: string,
  repo: string,
  runId: number
): Promise<WorkflowRunState | null> {
  try {
    const response = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs/{run_id}",
      { owner, repo, run_id: runId }
    );
    const parsed = WorkflowRunStateSchema.safeParse(response.data);
    return parsed.success
      ? { status: parsed.data.status, runAttempt: parsed.data.run_attempt }
      : null;
  } catch {
    return null;
  }
}

export type WorkflowRunWriteResult =
  | { ok: true }
  | { ok: false; detail: string };

export async function cancelWorkflowRun(
  octokit: Octokit,
  owner: string,
  repo: string,
  runId: number
): Promise<WorkflowRunWriteResult> {
  try {
    await octokit.request(
      "POST /repos/{owner}/{repo}/actions/runs/{run_id}/cancel",
      { owner, repo, run_id: runId }
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, detail: writeFailureDetail(error) };
  }
}

export async function rerunWorkflowRun(
  octokit: Octokit,
  owner: string,
  repo: string,
  runId: number
): Promise<WorkflowRunWriteResult> {
  try {
    await octokit.request(
      "POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun",
      { owner, repo, run_id: runId }
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, detail: writeFailureDetail(error) };
  }
}

function writeFailureDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const status = extractGitHubErrorStatus(error);
  return status === null ? message : `HTTP ${status}: ${message}`;
}

export const CANCELLED_RUN_CONCLUSION = "cancelled";

export type HeadWorkflowRun = {
  id: number;
  workflowId: number;
  runNumber: number;
  workflow: string;
  runAttempt: number;
  conclusion: string | null;
  status: string;
  updatedAtMs: number;
};

const HEAD_RUNS_PAGE_SIZE = 100;

const HeadRunsResponseSchema = z.object({
  workflow_runs: z.array(
    z.object({
      id: z.number().int(),
      workflow_id: z.number().int(),
      run_number: z.number().int().positive(),
      name: z.string().nullable(),
      run_attempt: z.number().int().positive(),
      conclusion: z.string().nullable(),
      status: z.string(),
      updated_at: z.string().datetime(),
    })
  ),
});

export async function listRunsOnHead(
  octokit: Octokit,
  owner: string,
  repo: string,
  headSha: string
): Promise<HeadWorkflowRun[] | null> {
  try {
    const response = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs",
      { owner, repo, head_sha: headSha, per_page: HEAD_RUNS_PAGE_SIZE }
    );
    const parsed = HeadRunsResponseSchema.safeParse(response.data);
    if (!parsed.success) {
      return null;
    }
    return parsed.data.workflow_runs.map((run) => ({
      id: run.id,
      workflowId: run.workflow_id,
      runNumber: run.run_number,
      workflow: run.name ?? UNNAMED_WORKFLOW,
      runAttempt: run.run_attempt,
      conclusion: run.conclusion,
      status: run.status,
      updatedAtMs: Date.parse(run.updated_at),
    }));
  } catch {
    return null;
  }
}

const RunJobNamesSchema = z.object({
  total_count: z.number().int().nonnegative(),
  jobs: z.array(z.object({ name: z.string() })),
});

const JOBS_PAGE_SIZE = 100;

export type RunJobNames = {
  names: string[];
  complete: boolean;
};

export async function listRunJobNames(
  octokit: Octokit,
  owner: string,
  repo: string,
  runId: number
): Promise<RunJobNames | null> {
  try {
    const response = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs",
      { owner, repo, run_id: runId, per_page: JOBS_PAGE_SIZE }
    );
    const parsed = RunJobNamesSchema.safeParse(response.data);
    if (!parsed.success) {
      return null;
    }
    return {
      names: parsed.data.jobs.map((job) => job.name),
      complete: parsed.data.total_count <= parsed.data.jobs.length,
    };
  } catch {
    return null;
  }
}
