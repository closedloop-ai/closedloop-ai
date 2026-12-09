export function gateRestoredRead<TData>(
  isViewReady: boolean,
  read: { data: TData | undefined; isPending: boolean }
): { data: TData | undefined; isPending: boolean } {
  if (isViewReady) {
    return { data: read.data, isPending: read.isPending };
  }
  return { data: undefined, isPending: true };
}
