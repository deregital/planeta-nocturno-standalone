'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export function ConfirmActionDialog({
  action,
  title,
  description,
  confirmLabel,
  triggerLabel,
  pending,
  fields,
  children,
  triggerVariant = 'destructiveGhost',
  confirmVariant = 'destructive',
  confirmationText,
  warning,
}: {
  action: (formData: FormData) => void;
  title: string;
  description: string;
  confirmLabel: string;
  triggerLabel: string;
  pending: boolean;
  fields: Record<string, string>;
  children: React.ReactNode;
  triggerVariant?: React.ComponentProps<typeof Button>['variant'];
  confirmVariant?: React.ComponentProps<typeof Button>['variant'];
  /** Si está, hay que escribirlo tal cual para habilitar la confirmación. */
  confirmationText?: string;
  /** Aviso destacado, para acciones que no se pueden deshacer. */
  warning?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const wasPending = useRef(false);
  const inputId = useId();

  useEffect(() => {
    if (wasPending.current && !pending) {
      setOpen(false);
    }
    wasPending.current = pending;
  }, [pending]);

  const confirmed =
    !confirmationText || typed.trim() === confirmationText.trim();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) setTyped('');
      }}
    >
      <DialogTrigger asChild>
        <Button
          type='button'
          variant={triggerVariant}
          size='icon'
          disabled={pending}
          aria-label={triggerLabel}
          title={triggerLabel}
        >
          {children}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {warning && (
          <p
            role='alert'
            className='rounded-md border border-red-200 bg-red-50 p-3 text-sm font-medium break-words text-red-700'
          >
            {warning}
          </p>
        )}
        {confirmationText && (
          <div className='min-w-0 space-y-2'>
            {/* Párrafo y no <Label>: el label no deja seleccionar el texto. */}
            <p id={inputId} className='text-sm font-medium break-words'>
              Escribí <strong>{confirmationText}</strong> para confirmar
            </p>
            <Input
              aria-labelledby={inputId}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete='off'
              autoCapitalize='none'
              spellCheck={false}
              disabled={pending}
            />
          </div>
        )}
        <DialogFooter>
          <Button
            type='button'
            variant='ghost'
            onClick={() => setOpen(false)}
            disabled={pending}
          >
            Cancelar
          </Button>
          <form action={action}>
            {Object.entries(fields).map(([name, value]) => (
              <input key={name} type='hidden' name={name} value={value} />
            ))}
            <Button
              type='submit'
              variant={confirmVariant}
              loading={pending}
              disabled={!confirmed}
            >
              {confirmLabel}
            </Button>
          </form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
