'use client';

import { Trash2 } from 'lucide-react';
import { useActionState } from 'react';

import {
  type DeleteState,
  deleteRolePackage,
  deleteRoleTemplate,
} from '@/app/control/(protected)/role-templates/actions';
import { ConfirmActionDialog } from '@/components/common/ConfirmActionDialog';

export default function DeleteTemplateItemButton({
  kind,
  id,
  name,
  packageCount = 0,
}: {
  kind: 'template' | 'package';
  id: string;
  name: string;
  packageCount?: number;
}) {
  const [state, action, pending] = useActionState<DeleteState, FormData>(
    kind === 'template' ? deleteRoleTemplate : deleteRolePackage,
    {},
  );

  const description =
    kind === 'package'
      ? `Se eliminará la plantilla ${name}. Los roles que agrupa y las plataformas ya creadas no cambian.`
      : packageCount > 0
        ? `Se eliminará el rol ${name} y se quitará de ${packageCount} plantilla(s). Las plataformas ya creadas conservan el rol.`
        : `Se eliminará el rol ${name}. Las plataformas ya creadas conservan el rol.`;

  return (
    <div className='space-y-1'>
      <ConfirmActionDialog
        action={action}
        pending={pending}
        title={kind === 'package' ? 'Eliminar plantilla' : 'Eliminar rol'}
        description={description}
        confirmLabel='Eliminar'
        triggerLabel={`Eliminar ${name}`}
        fields={{ id }}
      >
        <Trash2 />
      </ConfirmActionDialog>
      {state.error && <p className='text-xs text-red-600'>{state.error}</p>}
    </div>
  );
}
