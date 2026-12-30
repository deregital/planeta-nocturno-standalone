'use client';

import { useEffect } from 'react';

import { UserForm, type UserData } from '@/components/admin/config/UserForm';
import { CARD_CLASS, SECONDARY_BUTTON_CLASS } from '@/editions/expo/ui';
import { useProfileForm } from '@/features/profile/useProfileForm';

export default function EditProfile({
  initialData,
  onClose,
}: {
  initialData: Omit<UserData, 'password'>;
  onClose: () => void;
}) {
  const { formProps, saved } = useProfileForm(initialData);
  useEffect(() => {
    if (saved) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sólo al guardar
  }, [saved]);

  return (
    <div
      // Scrollea la página: un scroll adentro de otro molesta en el celular.
      className={`${CARD_CLASS} flex min-w-0 flex-col gap-3 p-4 [&_form]:max-h-none [&_form]:overflow-visible [&_form]:px-0`}
    >
      <UserForm {...formProps} />
      <button
        type='button'
        disabled={formProps.isPending}
        onClick={onClose}
        className={SECONDARY_BUTTON_CLASS}
      >
        Cancelar
      </button>
    </div>
  );
}
