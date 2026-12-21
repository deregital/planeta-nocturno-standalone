'use client';

import { Copy } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { serializeRoleShare } from '@/lib/rbac/role-share';

export default function CopyRoleButton({
  role,
}: {
  role: {
    name: string;
    description: string | null;
    permissions: readonly string[];
  };
}) {
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(serializeRoleShare(role));
      toast.success(`Copiaste el rol ${role.name}`, {
        description:
          'Pegalo en "Importar rol" de otra plataforma para crearlo igual.',
      });
    } catch {
      toast.error('No se pudo copiar. Probá de nuevo.');
    }
  }

  return (
    <Button
      variant='ghost'
      size='icon'
      aria-label={`Copiar ${role.name}`}
      title='Copiar como texto'
      onClick={handleCopy}
    >
      <Copy />
    </Button>
  );
}
