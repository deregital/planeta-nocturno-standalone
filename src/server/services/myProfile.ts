import 'server-only';

import { redirect } from 'next/navigation';

import { trpc } from '@/server/trpc/server';

/** Datos propios para "Mis datos" (o "Perfil"). Exige `profile:read` antes. */
export async function loadMyProfile(userId: string) {
  const [user, links] = await Promise.all([
    trpc.user.getById(userId),
    trpc.user.myLinks(),
  ]);
  if (!user) redirect('/login');

  return {
    initialData: {
      fullName: user.fullName,
      name: user.name,
      email: user.email,
      birthDate: user.birthDate,
      dni: user.dni,
      role: user.role,
      gender: user.gender,
      phoneNumber: user.phoneNumber,
      instagram: user.instagram ?? '',
    },
    links: { mercadopago: user.mercadopago, links },
  };
}
