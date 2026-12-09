"use client";

import {
  InviteMemberStatus,
  OrgInviteRole,
} from "@repo/api/src/types/onboarding";
import { Button } from "@repo/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/design-system/components/ui/dialog";
import { Input } from "@repo/design-system/components/ui/input";
import { toast } from "@repo/design-system/components/ui/sonner";
import { Loader2, Plus, Trash2, UserPlus } from "lucide-react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useInviteMembers } from "../hooks/use-organizations";
import { collectEmails } from "../lib/email";

type EmailRow = {
  id: string;
  email: string;
};

type InviteTeamDialogProps = {
  readonly trigger?: ReactNode;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
};

export function InviteTeamDialog({
  trigger,
  open: controlledOpen,
  onOpenChange,
}: InviteTeamDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange]
  );
  const [rows, setRows] = useState<EmailRow[]>([
    { id: createRowId(), email: "" },
  ]);
  const inviteMembers = useInviteMembers();

  const addRow = useCallback(() => {
    setRows((prev) => [...prev, { id: createRowId(), email: "" }]);
  }, []);

  const updateRow = useCallback((id: string, email: string) => {
    setRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, email } : row))
    );
  }, []);

  const removeRow = useCallback((id: string) => {
    setRows((prev) => {
      if (prev.length <= 1) {
        return [{ id: createRowId(), email: "" }];
      }
      return prev.filter((row) => row.id !== id);
    });
  }, []);

  const { valid: validEmails, invalid: invalidEmails } = useMemo(
    () => collectEmails(rows.map((row) => row.email)),
    [rows]
  );

  const resetRows = useCallback(() => {
    setRows([{ id: createRowId(), email: "" }]);
  }, []);

  const handleSend = useCallback(async () => {
    if (invalidEmails.length > 0) {
      toast.error(
        `Invalid email${invalidEmails.length === 1 ? "" : "s"}: ${invalidEmails.join(", ")}`
      );
      return;
    }
    if (validEmails.length === 0) {
      toast.error("Add at least one email to send invitations");
      return;
    }

    try {
      const result = await inviteMembers.mutateAsync({
        emailAddresses: validEmails,
        role: OrgInviteRole.Member,
      });

      const failedEmails = result.results
        .filter((r) => r.status === InviteMemberStatus.Failed)
        .map((r) => r.email);

      if (failedEmails.length > 0 || result.invited === 0) {
        toast.error(
          failedEmails.length > 0
            ? `Failed to invite: ${failedEmails.join(", ")}`
            : "No invitations were sent"
        );
        return;
      }

      toast.success(
        `Sent ${result.invited} invitation${result.invited === 1 ? "" : "s"}`
      );
      resetRows();
      setOpen(false);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to send invitations";
      toast.error(message);
    }
  }, [inviteMembers, invalidEmails, validEmails, resetRows, setOpen]);

  const isSending = inviteMembers.isPending;

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite your team</DialogTitle>
          <DialogDescription>
            Invite teammates by email. They&apos;ll join your organization when
            they accept.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {rows.map((row, index) => {
            const rowNumber = rows.length > 1 ? index + 1 : null;
            return (
              <div className="flex items-center gap-2" key={row.id}>
                <Input
                  aria-label={
                    rowNumber
                      ? `Email address, row ${rowNumber}`
                      : "Email address"
                  }
                  className="flex-1"
                  disabled={isSending}
                  onChange={(e) => updateRow(row.id, e.target.value)}
                  placeholder="teammate@company.com"
                  type="email"
                  value={row.email}
                />
                {rowNumber && (
                  <Button
                    aria-label={`Remove email row ${rowNumber}`}
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                    disabled={isSending}
                    onClick={() => removeRow(row.id)}
                    size="icon"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            );
          })}
          <Button
            className="text-muted-foreground"
            disabled={isSending}
            onClick={addRow}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Plus className="h-4 w-4" />
            Add another
          </Button>
        </div>

        <DialogFooter>
          <Button
            disabled={isSending || validEmails.length === 0}
            onClick={handleSend}
            type="button"
          >
            {isSending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            {validEmails.length > 0
              ? `Send ${validEmails.length} invitation${validEmails.length === 1 ? "" : "s"}`
              : "Send invitations"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function createRowId(): string {
  return `invite-row-${Math.random().toString(36).slice(2, 10)}`;
}
