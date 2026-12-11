import { GridInteractionContract } from "@repo/design-system/components/ui/grid-interaction-contract";
import { GridRowDragHandle } from "@repo/design-system/components/ui/grid-row-drag-handle";
import {
  GridTableV2,
  type GridTableV2Column,
  type GridTableV2Group,
} from "@repo/design-system/components/ui/grid-table-v2";
import { GridTableV2Mode } from "@repo/design-system/lib/grid-table-v2-types";
import { useState } from "react";

type PointerContractRow = { id: string; name: string };

const POINTER_CONTRACT_COLUMNS: readonly GridTableV2Column[] = [
  { id: "name", label: "Name" },
];
const POINTER_ALPHA: PointerContractRow = {
  id: "pointer-alpha",
  name: "Alpha",
};
const POINTER_BETA: PointerContractRow = {
  id: "pointer-beta",
  name: "Beta",
};
const POINTER_CONTRACT_GROUPS: readonly GridTableV2Group<PointerContractRow>[] =
  [
    { items: [POINTER_ALPHA], key: "active", label: "Active" },
    { items: [POINTER_BETA], key: "done", label: "Done" },
  ];

export function PointerContractGridStory() {
  const [moves, setMoves] = useState(0);
  return (
    <GridInteractionContract>
      <div>
        <span className="sr-only" data-testid="pointer-contract-moves">
          {moves}
        </span>
        <GridTableV2<PointerContractRow>
          columns={POINTER_CONTRACT_COLUMNS}
          getRowId={(row) => row.id}
          gridTemplateColumns="minmax(200px, 1fr) 160px"
          groups={[...POINTER_CONTRACT_GROUPS]}
          items={[]}
          leadingLabel="Name"
          mode={GridTableV2Mode.Expanded}
          onGroupDrop={() => setMoves((count) => count + 1)}
          renderCell={(_columnId, row) => (
            <input aria-label={`Edit ${row.name}`} defaultValue={row.name} />
          )}
          renderLead={(row) => (
            <div className="flex items-center gap-2">
              <GridRowDragHandle aria-label={`Drag to reorder ${row.name}`} />
              <button type="button">{row.name}</button>
            </div>
          )}
        />
      </div>
    </GridInteractionContract>
  );
}

export function createPointerContractDataTransfer() {
  const data = new Map<string, string>();
  const types: string[] = [];
  return {
    dropEffect: "none",
    effectAllowed: "none",
    getData: (type: string) => data.get(type) ?? "",
    setData: (type: string, value: string) => data.set(type, value),
    types,
  };
}

export function pointerContractEvent(
  pointerId: number,
  clientX: number,
  clientY: number
) {
  return { button: 0, clientX, clientY, pointerId, pointerType: "mouse" };
}
