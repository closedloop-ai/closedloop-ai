export const Detector = {
  ChildPromptUse: "child-prompt-use",
  CompletedTurnUse: "completed-turn-use",
  GitBranchReadback: "git-branch-readback",
  GitCommitHead: "git-commit-head",
  SavedReplyUse: "saved-reply-use",
  SettledReadUse: "settled-read-use",
} as const;

export type Detector = (typeof Detector)[keyof typeof Detector];
