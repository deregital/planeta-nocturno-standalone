'use client';

import { signOut } from 'next-auth/react';
import { useState } from 'react';

import { resetPostHogUser } from '@/hooks/usePostHogIdentify';

export function useSignOut() {
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    resetPostHogUser();
    try {
      // Sin usar la URL que devuelve el servidor: fuera de Vercel es `localhost`.
      // Al recargar sin sesión, el middleware lleva al ingreso.
      await signOut({ redirect: false });
      window.location.reload();
    } catch {
      setSigningOut(false);
    }
  }

  return { signingOut, handleSignOut };
}
