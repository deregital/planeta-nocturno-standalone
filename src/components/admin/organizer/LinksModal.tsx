'use client';

import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import z from 'zod';

import InputWithLabel from '@/components/common/InputWithLabel';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  MAX_USER_LINK_LABEL,
  MAX_USER_LINKS,
  type UserLinkInput,
  userLinkInputSchema,
  type UserLinkView,
} from '@/lib/links/user-links';
import { trpc } from '@/server/trpc/client';

interface LinksModalParams {
  mercadopago?: string | null;
  links?: UserLinkView[];
  organizerId?: string;
  /** self: el usuario edita sus propios enlaces desde Mis datos. */
  mode?: 'organizer' | 'self';
}

type Row = { key: string; url: string; label: string };
type RowErrors = { url?: string; label?: string };

const MAX_MERCADOPAGO = 24;

let rowKey = 0;
const newRow = (url = '', label = ''): Row => ({
  key: `row-${++rowKey}`,
  url,
  label,
});

export default function LinksModal({
  mercadopago,
  links = [],
  organizerId,
  mode = 'organizer',
}: LinksModalParams) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [alias, setAlias] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [aliasError, setAliasError] = useState<string>();
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});

  const onSaved = () => {
    setOpen(false);
    toast.success('Enlaces guardados');
    if (mode === 'self') {
      void utils.user.myLinks.invalidate();
      router.refresh();
      return;
    }
    void utils.organizer.getInfoById.invalidate();
  };
  const onError = (error: { message: string }) =>
    toast.error(error.message || 'No se pudieron guardar los enlaces');
  const updateOwn = trpc.user.updateOwnLinks.useMutation({
    onSuccess: onSaved,
    onError,
  });
  const updateOther = trpc.user.updateLinks.useMutation({
    onSuccess: onSaved,
    onError,
  });
  const isPending = updateOwn.isPending || updateOther.isPending;

  const hasLinks = Boolean(mercadopago || links.length > 0);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      // Cada vez que se abre, parte de lo guardado.
      setAlias(mercadopago ?? '');
      setRows(
        links.length > 0
          ? links.map((link) => newRow(link.url, link.label ?? ''))
          : [newRow()],
      );
      setAliasError(undefined);
      setRowErrors({});
    }
    setOpen(next);
  };

  const updateRow = (key: string, patch: Partial<Row>) => {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
    setRowErrors((current) => {
      if (!current[key]) return current;
      const rest = { ...current };
      delete rest[key];
      return rest;
    });
  };

  const removeRow = (key: string) =>
    setRows((current) => current.filter((row) => row.key !== key));

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    const trimmedAlias = alias.trim();
    const nextAliasError =
      trimmedAlias.length > MAX_MERCADOPAGO
        ? `El CVU/Alias debe ser menor a ${MAX_MERCADOPAGO} caracteres`
        : undefined;

    const errors: Record<string, RowErrors> = {};
    const parsed: UserLinkInput[] = [];
    for (const row of rows) {
      // Una fila vacía no cuenta.
      if (!row.url.trim() && !row.label.trim()) continue;
      if (!row.url.trim()) {
        errors[row.key] = { url: 'Pegá el enlace' };
        continue;
      }
      const result = userLinkInputSchema.safeParse({
        url: row.url,
        label: row.label,
      });
      if (!result.success) {
        const properties = z.treeifyError(result.error).properties;
        errors[row.key] = {
          url: properties?.url?.errors[0],
          label: properties?.label?.errors[0],
        };
        continue;
      }
      parsed.push(result.data);
    }

    setAliasError(nextAliasError);
    setRowErrors(errors);
    if (nextAliasError || Object.keys(errors).length > 0) return;

    const input = { mercadopago: trimmedAlias || null, links: parsed };
    if (mode === 'self') {
      updateOwn.mutate(input);
    } else if (organizerId) {
      updateOther.mutate({ ...input, id: organizerId });
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {mode === 'self' ? (
          <Button variant='ghost' type='button'>
            {hasLinks ? <Pencil /> : <Plus />}
            {hasLinks ? 'Editar enlaces' : 'Agregar enlaces'}
          </Button>
        ) : hasLinks ? (
          <Button
            variant='ghost'
            size='icon'
            type='button'
            aria-label='Editar enlaces'
          >
            <Pencil />
          </Button>
        ) : (
          <Button variant='ghost' type='button'>
            <Plus /> Agregar
          </Button>
        )}
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className='font-bold text-xl'>Enlaces</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className='flex flex-col gap-4'>
          <div className='flex flex-col gap-1'>
            <InputWithLabel
              id='mercadopago'
              name='mercadopago'
              label='Alias/CVU (opcional)'
              placeholder='alias.mp o CVU'
              value={alias}
              onChange={(e) => {
                setAlias(e.target.value);
                setAliasError(undefined);
              }}
              error={aliasError}
            />
            <p className='pl-1 text-xs text-muted-foreground'>
              {mode === 'self'
                ? 'Para que te transfieran. Se copia desde tu perfil.'
                : 'Para transferirle. Se copia desde el perfil.'}
            </p>
          </div>

          <div className='flex flex-col gap-2'>
            <div className='flex flex-col gap-1 pl-1'>
              <span className='text-sm font-medium'>
                Enlaces ({rows.length}/{MAX_USER_LINKS})
              </span>
              <p className='text-xs text-muted-foreground'>
                {mode === 'self'
                  ? 'Aparecen en la barra de arriba con el ícono de cada sitio.'
                  : 'Aparecen en su barra de arriba con el ícono de cada sitio.'}
              </p>
            </div>
            {rows.map((row, index) => (
              <div
                key={row.key}
                className='flex flex-col gap-2 rounded-md border border-stroke p-3'
              >
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-sm font-medium'>
                    Enlace {index + 1}
                  </span>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    aria-label={`Quitar enlace ${index + 1}`}
                    onClick={() => removeRow(row.key)}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <InputWithLabel
                  id={`${row.key}-url`}
                  label='Enlace'
                  inputMode='url'
                  autoComplete='off'
                  placeholder='https://drive.google.com/...'
                  value={row.url}
                  onChange={(e) => updateRow(row.key, { url: e.target.value })}
                  error={rowErrors[row.key]?.url}
                />
                <InputWithLabel
                  id={`${row.key}-label`}
                  label='Nombre (opcional)'
                  placeholder='Si lo dejás vacío, el de la página'
                  maxLength={MAX_USER_LINK_LABEL}
                  value={row.label}
                  onChange={(e) =>
                    updateRow(row.key, { label: e.target.value })
                  }
                  error={rowErrors[row.key]?.label}
                />
              </div>
            ))}
            {rows.length < MAX_USER_LINKS && (
              <Button
                type='button'
                variant='ghost'
                className='self-start'
                onClick={() => setRows((current) => [...current, newRow()])}
              >
                <Plus /> Agregar enlace
              </Button>
            )}
          </div>

          <DialogFooter>
            <DialogTrigger asChild>
              <Button variant='ghost' type='button'>
                Cancelar
              </Button>
            </DialogTrigger>
            <Button type='submit' loading={isPending}>
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
