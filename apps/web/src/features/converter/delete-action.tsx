import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '../../components/ui/button.js';
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '../../components/ui/alert-dialog.js';
import { responseError } from '../../lib/api.js';
import type { DeleteActionProps } from './types.js';

export function DeleteAction({
  name,
  description,
  onDelete,
  onDeleted,
  disabled = false,
}: DeleteActionProps) {
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: async () => {
      const response = await onDelete();
      if (response.status !== 204) throw new Error(responseError(response.body));
    },
    onSuccess: () => {
      setOpen(false);
      onDeleted();
    },
  });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (remove.isPending) return;
        setOpen(next);
        remove.reset();
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          className="button-secondary button-delete"
          disabled={disabled}
          aria-label={`Delete ${name}`}
          title={
            disabled ? 'This entry is managed by configuration or is currently in use' : undefined
          }
        >
          Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error && (
          <p role="alert" className="text-sm text-red-400">
            {remove.error.message}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
          <Button
            className="button-secondary button-delete"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? 'Deleting…' : 'Delete'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
