"use client";

import {
  CELL_CLASSES,
  CELL_LINK_CLASSES,
} from "@repo/app/documents/components/table/cells/shared-cell-styles";
import { createContext, useContext } from "react";

export const DocumentCellFrame = {
  Own: "own",
  Host: "host",
} as const;
export type DocumentCellFrame =
  (typeof DocumentCellFrame)[keyof typeof DocumentCellFrame];

export const DocumentCellFrameContext = createContext<DocumentCellFrame>(
  DocumentCellFrame.Own
);

export type DocumentCellClasses = {
  box: string;
  bareBox: string;
  contentBox: string;
  trackBox: string;
  trackControl: string;
};

export function useDocumentCellClasses(): DocumentCellClasses {
  return useContext(DocumentCellFrameContext) === DocumentCellFrame.Host
    ? HOSTED_CELL_CLASSES
    : OWN_CELL_CLASSES;
}

const OWN_CELL_CLASSES: DocumentCellClasses = {
  box: CELL_CLASSES,
  bareBox: CELL_LINK_CLASSES,
  contentBox: "flex h-full min-h-11 shrink-0 items-center border-l px-3",
  trackBox: "h-full min-h-11 w-[124px] shrink-0",
  trackControl: CELL_CLASSES,
};

const HOSTED_FILL = "-mx-3 h-full min-h-11 min-w-0 flex-1 self-stretch";

const HOSTED_CELL_CLASSES: DocumentCellClasses = {
  box: `${HOSTED_FILL} flex items-center px-3 py-2`,
  bareBox: HOSTED_FILL,
  contentBox: `${HOSTED_FILL} flex items-center px-3`,
  trackBox: HOSTED_FILL,
  trackControl: "flex h-full min-h-11 w-full items-center px-3 py-2",
};
