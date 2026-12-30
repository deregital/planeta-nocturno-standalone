'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect } from 'react';
import { toast } from 'sonner';

import { updateProfile } from '@/app/(backoffice)/profile/actions';
import { type UserData } from '@/components/admin/config/UserForm';
import { usePermissions } from '@/components/rbac/PermissionsProvider';

/** Edición de los datos propios: devuelve lo que necesita `UserForm`. */
export function useProfileForm(initialData: Omit<UserData, 'password'>) {
  const router = useRouter();
  const { can, roleName } = usePermissions();
  const [state, formAction, isPending] = useActionState(updateProfile, {
    data: initialData,
  });

  // `state` entero: cada guardado avisa, también el segundo seguido.
  useEffect(() => {
    if (!state.success) return;
    toast.success('Perfil actualizado correctamente');
    router.refresh();
  }, [state, router]);

  return {
    saved: state.success === true,
    formProps: {
      type: 'EDIT' as const,
      initialState: state.data
        ? { ...state.data, role: initialData.role }
        : initialData,
      formAction,
      isPending,
      errors: state.errors,
      lockedRole: initialData.role,
      lockedRoleLabel: roleName ?? undefined,
      readOnly: !can('profile:update'),
    },
  };
}
