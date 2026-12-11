export function contentViewportClasses(input: {
  detailSessionId: string | null;
  detailBranchId: string | null;
  detailDocumentSlug: string | null;
  detailProjectId: string | null;
  agentDetailOpen: boolean;
}): string {
  return input.detailSessionId ||
    input.detailBranchId ||
    input.detailDocumentSlug ||
    input.detailProjectId ||
    input.agentDetailOpen
    ? "flex min-h-0 flex-1 flex-col overflow-hidden"
    : "flex-1 overflow-auto";
}
