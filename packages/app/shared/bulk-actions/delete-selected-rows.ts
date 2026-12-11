/** Preserve a result per selected ID even when one row refuses or rejects. */
export async function deleteSelectedRows(
  ids: readonly string[],
  remove: (id: string) => Promise<boolean>
): Promise<SelectedRowsDeleteOutcome> {
  const settlements = await Promise.allSettled(
    ids.map(async (id) => remove(id))
  );
  const deletedIds = ids.filter((_id, index) => {
    const settlement = settlements[index];
    return settlement?.status === "fulfilled" && settlement.value;
  });
  const deleted = new Set(deletedIds);
  const rejection = settlements.find(
    (settlement) => settlement.status === "rejected"
  );
  return {
    deletedIds,
    failedIds: ids.filter((id) => !deleted.has(id)),
    ...(rejection ? { error: rejection.reason } : {}),
  };
}

type SelectedRowsDeleteOutcome = {
  deletedIds: string[];
  failedIds: string[];
  error?: unknown;
};
