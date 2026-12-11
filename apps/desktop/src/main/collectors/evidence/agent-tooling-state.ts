type ToolingStateRoot = {
  root: RegExp;
  committed: RegExp;
};

const CLOSEDLOOP_PLUGIN_STATE: ToolingStateRoot = {
  root: /(?:^|[\\/])\.closedloop-ai[\\/](.+)$/,
  committed: /^(?:loops-setup\.sh$|settings[\\/])/,
};

const TOOLING_STATE_ROOTS: readonly ToolingStateRoot[] = [
  CLOSEDLOOP_PLUGIN_STATE,
];

export function isAgentToolingStatePath(path: string): boolean {
  for (const { root, committed } of TOOLING_STATE_ROOTS) {
    const match = root.exec(path);
    if (match && !committed.test(match[1])) {
      return true;
    }
  }
  return false;
}
