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
      await signOut();
    } catch {
      setSigningOut(false);
    }
  }

  return { signingOut, handleSignOut };
}
