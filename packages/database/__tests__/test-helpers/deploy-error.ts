export type DeployError = Error & {
  stdout?: string;
  stderr?: string;
};

export function makeDeployError(input: {
  message?: string;
  stdout?: string;
  stderr?: string;
}): DeployError {
  const error: DeployError = new Error(input.message ?? "deploy failed");
  error.stdout = input.stdout ?? "";
  error.stderr = input.stderr ?? "";
  return error;
}
