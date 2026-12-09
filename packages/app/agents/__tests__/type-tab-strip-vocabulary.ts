export type TypeTabSegment = {
  value: string;
  label: string;
};

export const EXPECTED_TYPE_TAB_SEGMENTS: readonly TypeTabSegment[] = [
  { value: "all", label: "All" },
  { value: "subagent", label: "Agents" },
  { value: "command", label: "Commands" },
  { value: "skill", label: "Skills" },
  { value: "plugin", label: "Plugins" },
  { value: "mcp", label: "MCPs" },
  { value: "tool", label: "Tools" },
  { value: "hook", label: "Hooks" },
];

export const EXPECTED_TYPE_TAB_LABELS: readonly string[] =
  EXPECTED_TYPE_TAB_SEGMENTS.map((segment) => segment.label);
