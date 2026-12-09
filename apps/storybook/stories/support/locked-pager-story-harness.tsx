import { BRANCHES_NOUN } from "@repo/app/branches/lib/branches-noun";
import { buildTableRangeReadout } from "@repo/design-system/components/ui/table-page-size-select";
import { TablePaginationFooter } from "@repo/design-system/components/ui/table-pagination-footer";
import { TablePagination } from "@repo/design-system/components/ui/table-pagination-v2";
import { pluralize } from "@repo/design-system/lib/count-noun";
import { useState } from "react";

export const PAGE_SIZE = 25;
const TOTAL_ROWS = 240;
export const TOTAL_PAGES = 10;

export const SETTLED_READOUT =
  buildTableRangeReadout({
    noun: pluralize(BRANCHES_NOUN, TOTAL_ROWS),
    page: 0,
    pageSize: PAGE_SIZE,
    total: TOTAL_ROWS,
  }) ?? "";

export const MIDDLE_PAGE = 5;

export const MIDDLE_PAGE_READOUT =
  buildTableRangeReadout({
    noun: pluralize(BRANCHES_NOUN, TOTAL_ROWS),
    page: MIDDLE_PAGE,
    pageSize: PAGE_SIZE,
    total: TOTAL_ROWS,
  }) ?? "";

type LockedPagerHarnessProps = {
  onPageChange: (page: number) => void;
};

export function FooterLockedWithoutReadout({
  onPageChange,
}: LockedPagerHarnessProps) {
  const [isLocked, setLocked] = useState(false);
  return (
    <TablePaginationFooter
      disabled={isLocked}
      onPageChange={(page) => {
        onPageChange(page);
        setLocked(true);
      }}
      page={0}
      readout={isLocked ? undefined : SETTLED_READOUT}
      totalPages={TOTAL_PAGES}
    />
  );
}

export function PagerLockedOnRequestedPage({
  onPageChange,
}: LockedPagerHarnessProps) {
  const [requestedPage, setRequestedPage] = useState<number | null>(null);
  return (
    <TablePagination
      disabled={requestedPage !== null}
      onPageChange={(page) => {
        onPageChange(page);
        setRequestedPage(page);
      }}
      page={requestedPage ?? 0}
      totalPages={TOTAL_PAGES}
    />
  );
}
