export const GRAPH_RESET_EVENT = "ds.graph.reset";

export function dispatchGraphReset(): void {
  if (globalThis.document === undefined) {
    return;
  }
  globalThis.document.dispatchEvent(new CustomEvent(GRAPH_RESET_EVENT));
}
