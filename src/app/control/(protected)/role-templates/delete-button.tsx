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
      ? `Se eliminará el paquete ${name}. Las plantillas que agrupa y las plataformas ya creadas no cambian.`
      : packageCount > 0
        ? `Se eliminará la plantilla ${name} y se quitará de ${packageCount} paquete(s). Las plataformas ya creadas conservan el rol.`
        : `Se eliminará la plantilla ${name}. Las plataformas ya creadas conservan el rol.`;

  return (
    <div className='space-y-1'>
      <ConfirmActionDialog
        action={action}
        pending={pending}
        title={kind === 'package' ? 'Eliminar paquete' : 'Eliminar plantilla'}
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
