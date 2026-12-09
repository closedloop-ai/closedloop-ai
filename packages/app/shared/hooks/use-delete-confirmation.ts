"use client";

import { useCallback, useState } from "react";

type UseDeleteConfirmationOptions<T> = {
  onDelete: (id: string) => Promise<boolean>;
  getId: (item: T) => string;
};

type UseDeleteConfirmationReturn<T> = {
  isOpen: boolean;
  itemToDelete: T | null;
  isPending: boolean;
  requestDelete: (item: T) => void;
  confirmDelete: () => Promise<boolean>;
  setOpen: (open: boolean) => void;
};

export function useDeleteConfirmation<T>({
  onDelete,
  getId,
}: UseDeleteConfirmationOptions<T>): UseDeleteConfirmationReturn<T> {
  const [isOpen, setIsOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<T | null>(null);
  const [isPending, setIsPending] = useState(false);

  const requestDelete = useCallback((item: T) => {
    setItemToDelete(item);
    setIsOpen(true);
  }, []);

  const confirmDelete = useCallback(async (): Promise<boolean> => {
    if (!itemToDelete) {
      return false;
    }

    setIsPending(true);
    try {
      const result = await onDelete(getId(itemToDelete));
      setIsOpen(false);
      setItemToDelete(null);
      return result ?? false;
    } finally {
      setIsPending(false);
    }
  }, [itemToDelete, onDelete, getId]);

  const setOpen = useCallback((open: boolean) => {
    setIsOpen(open);
    if (!open) {
      setItemToDelete(null);
    }
  }, []);

  return {
    isOpen,
    itemToDelete,
    isPending,
    requestDelete,
    confirmDelete,
    setOpen,
  };
}
