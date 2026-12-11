"use client";

import { TablePaginationFooter } from "@repo/design-system/components/ui/table-pagination-footer";

type MyTasksPaginationFooterProps = {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  readout: string;
  truncationNote?: string | null;
  disabled?: boolean;
};

export function MyTasksPaginationFooter({
  page,
  totalPages,
  onPageChange,
  readout,
  truncationNote,
  disabled = false,
}: Readonly<MyTasksPaginationFooterProps>) {
  return (
    <TablePaginationFooter
      className="shrink-0 items-start sm:items-center"
      disabled={disabled}
      onPageChange={onPageChange}
      page={page}
      readout={readout}
      totalPages={totalPages}
      truncationNote={truncationNote}
    />
  );
}
