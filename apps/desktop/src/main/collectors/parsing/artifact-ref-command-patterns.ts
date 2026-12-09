export const MAX_ENV_ASSIGNMENT_PREFIX = 8;
const SHELL_COMMAND_POSITION_PREFIX = String.raw`(?:^|[;&|(\n\t])[^\S\n\t]*(?:[^\s=]+=\S+\s+){0,${MAX_ENV_ASSIGNMENT_PREFIX}}`;

export const GH_PR_CREATE_REGEX = new RegExp(
  `${SHELL_COMMAND_POSITION_PREFIX}gh\\s+pr\\s+create(?:$|[\\s'"])`
);

export const GH_PR_REVIEW_CMD_RE = new RegExp(
  `${SHELL_COMMAND_POSITION_PREFIX}gh\\s+pr\\s+(?:view|diff|review|checkout|comment)\\b`
);
export const GH_PR_FEEDBACK_WRITE_CMD_RE = new RegExp(
  `${SHELL_COMMAND_POSITION_PREFIX}gh\\s+pr\\s+(?:review|comment)\\b`
);
