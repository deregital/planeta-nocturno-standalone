'use client';

import { ClipboardPaste, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { usePermissions } from '@/components/rbac/PermissionsProvider';
import { Badge } from '@/components/ui/badge';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  getPermissionLabel,
  groupPermissionsByModule,
  isCapability,
  type TenantPermission,
  togglePermission,
} from '@/lib/rbac/permissions';
import {
  nextFreeRoleName,
  parseRoleShare,
  ROLE_NAME_MAX_LENGTH,
} from '@/lib/rbac/role-share';
import { trpc } from '@/server/trpc/client';

export default function ImportRoleDialog({
  existingNames,
}: {
  existingNames: string[];
}) {
  const router = useRouter();
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [name, setName] = useState('');

  const parsed = useMemo(
    () => (text.trim() ? parseRoleShare(text) : null),
    [text],
  );

  const takenNames = useMemo(
    () => new Set(existingNames.map((item) => item.toLocaleLowerCase('es'))),
    [existingNames],
  );

  // Los permisos que quien importa no tiene no se pueden otorgar: se quitan
  // junto con los que dependen de ellos, en vez de rechazar todo el rol.
  const { permissions, notGranted } = useMemo(() => {
    if (!parsed?.ok) return { permissions: [], notGranted: [] };
    const missing = parsed.role.permissions.filter(
      (permission) => !can(permission) && !isCapability(permission),
    );
    const kept = missing.reduce<TenantPermission[]>(
      (current, permission) => togglePermission(current, permission, false),
      parsed.role.permissions,
    );
    return {
      permissions: kept,
      notGranted: parsed.role.permissions.filter(
        (permission) => !kept.includes(permission),
      ),
    };
  }, [parsed, can]);

  const groups = useMemo(
    () =>
      groupPermissionsByModule()
        .map((group) => ({
          ...group,
          permissions: group.permissions.filter((permission) =>
            permissions.includes(permission),
          ),
        }))
        .filter((group) => group.permissions.length > 0),
    [permissions],
  );

  const trimmedName = name.trim();
  const nameTaken = takenNames.has(trimmedName.toLocaleLowerCase('es'));

  function reset() {
    setText('');
    setName('');
  }

  function handleTextChange(value: string) {
    setText(value);
    const result = value.trim() ? parseRoleShare(value) : null;
    setName(
      result?.ok ? nextFreeRoleName(result.role.name, existingNames) : '',
    );
  }

  async function handlePaste() {
    try {
      handleTextChange(await navigator.clipboard.readText());
    } catch {
      toast.error('No se pudo leer lo copiado. Pegalo en el cuadro de texto.');
    }
  }

  const createRole = trpc.accessRole.create.useMutation({
    onSuccess: () => {
      toast.success(`Rol ${trimmedName} creado`);
      setOpen(false);
      reset();
      router.refresh();
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  function handleImport() {
    if (!parsed?.ok || !trimmedName || nameTaken) return;
    createRole.mutate({
      name: trimmedName,
      description: parsed.role.description,
      permissions,
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (!value) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant='outline' className='w-full sm:w-auto'>
          <Upload />
          Importar rol
        </Button>
      </DialogTrigger>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>Importar rol</DialogTitle>
          <DialogDescription>
            Pegá el texto que copiaste con &quot;Copiar&quot; en Roles y
            permisos de otra plataforma.
          </DialogDescription>
        </DialogHeader>

        <div className='flex min-w-0 flex-col gap-4'>
          {/* Una vez reconocido el rol, el texto ya no aporta: queda la vista previa. */}
          {parsed?.ok ? (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='self-start'
              onClick={reset}
            >
              <ClipboardPaste />
              Pegar otro rol
            </Button>
          ) : (
            <div className='flex flex-col gap-2'>
              <Textarea
                aria-label='Rol copiado'
                value={text}
                onChange={(e) => handleTextChange(e.target.value)}
                placeholder='{ "planetaNocturnoRole": 1, ... }'
                className='max-h-40 min-h-24 font-mono text-xs'
              />
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='self-start'
                onClick={handlePaste}
              >
                <ClipboardPaste />
                Pegar lo copiado
              </Button>
            </div>
          )}

          {parsed && !parsed.ok && (
            <p className='text-sm text-destructive'>{parsed.error}</p>
          )}

          {parsed?.ok && (
            <>
              <div className='flex flex-col gap-1'>
                <Label htmlFor='import-role-name'>Nombre</Label>
                <Input
                  id='import-role-name'
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={ROLE_NAME_MAX_LENGTH}
                />
                {nameTaken && (
                  <p className='text-xs text-destructive'>
                    Ya existe un rol con ese nombre. Elegí otro.
                  </p>
                )}
                {parsed.role.description && (
                  <p className='text-xs break-words text-muted-foreground'>
                    {parsed.role.description}
                  </p>
                )}
              </div>

              <div className='flex flex-col gap-3'>
                <p className='text-sm font-semibold'>
                  Permisos ({permissions.length})
                </p>
                {groups.length === 0 && (
                  <p className='text-sm text-muted-foreground'>
                    El rol se crea sin permisos.
                  </p>
                )}
                {groups.map((group) => (
                  <div key={group.module} className='flex flex-col gap-1'>
                    <p className='text-xs font-medium text-accent-dark'>
                      {group.label}
                    </p>
                    <div className='flex flex-wrap gap-1'>
                      {group.permissions.map((permission) => (
                        <Badge
                          key={permission}
                          variant='outline'
                          className='max-w-full whitespace-normal'
                        >
                          {getPermissionLabel(permission)}
                        </Badge>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {notGranted.length > 0 && (
                <div className='rounded-lg border border-stroke bg-accent-ultra-light p-3 text-xs'>
                  <p className='font-medium'>
                    No se incluyen porque no los tenés:
                  </p>
                  <p className='mt-1 break-words text-muted-foreground'>
                    {notGranted.map(getPermissionLabel).join(', ')}
                  </p>
                </div>
              )}

              {parsed.ignored.length > 0 && (
                <div className='rounded-lg border border-stroke p-3 text-xs'>
                  <p className='font-medium'>
                    No existen en esta plataforma y se ignoran:
                  </p>
                  <p className='mt-1 font-mono break-words text-muted-foreground'>
                    {parsed.ignored.join(', ')}
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant='outline' onClick={() => setOpen(false)}>
            Cancelar
          </Button>
          <Button
            disabled={!parsed?.ok || !trimmedName || nameTaken}
            loading={createRole.isPending}
            onClick={handleImport}
          >
            Crear rol
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
