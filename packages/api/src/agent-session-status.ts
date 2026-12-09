export const AGENT_SUCCESS_STATUS_TERMS = ["success", "complete", "done"];
export const AGENT_FAILED_STATUS_TERMS = ["error", "fail"];

export const AGENT_SUCCESS_STATUS_PATTERN = new RegExp(
  AGENT_SUCCESS_STATUS_TERMS.join("|"),
  "i"
);
export const AGENT_FAILED_STATUS_PATTERN = new RegExp(
  AGENT_FAILED_STATUS_TERMS.join("|"),
  "i"
);
