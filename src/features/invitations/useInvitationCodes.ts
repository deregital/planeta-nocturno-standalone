'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';
import { INVITE_CODE_QUERY_PARAM } from '@/server/utils/constants';

export type InvitationCode = RouterOutputs['organizer']['getMyCodes'][number];

// Con el panel abierto, el jefe puede redistribuir y el código pasa a otra persona.
const CODE_NOT_YOURS_MESSAGE =
  'Este código ya no es tuyo (lo redistribuyeron o ya se usó). No lo compartas: actualizamos la lista.';

function isNotFound(error: { data?: { code?: string } | null }) {
  return error.data?.code === 'NOT_FOUND';
}

export function inviteUrl(eventSlug: string, code: InvitationCode) {
  return `${window.location.origin}/event/${eventSlug}?${INVITE_CODE_QUERY_PARAM}=${code.code}`;
}

/** Los códigos de un organizador en un evento: marcarlos como compartidos y para quién son. */
export function useInvitationCodes({
  eventId,
  initialCodes,
}: {
  eventId: string;
  initialCodes: InvitationCode[];
}) {
  const router = useRouter();
  const [codes, setCodes] = useState(initialCodes);

  useEffect(() => {
    setCodes(initialCodes);
  }, [initialCodes]);

  function patch(code: string, values: Partial<InvitationCode>) {
    setCodes((current) =>
      current.map((c) => (c.code === code ? { ...c, ...values } : c)),
    );
  }

  const setCodeShared = trpc.organizer.setCodeShared.useMutation({
    onError: (error, variables) => {
      patch(variables.code, { shared: !variables.shared });
      if (isNotFound(error)) {
        toast.error(CODE_NOT_YOURS_MESSAGE);
        router.refresh();
        return;
      }
      toast.error('No se pudo actualizar el estado de compartido');
    },
  });

  const setCodeSharedWith = trpc.organizer.setCodeSharedWith.useMutation({
    onError: () => toast.error('No se pudo guardar para quién es'),
  });

  function setShared(code: InvitationCode, shared: boolean, copied = false) {
    patch(code.code, { shared });
    // Aunque ya estuviera compartido: así se confirma que sigue siendo suyo.
    setCodeShared.mutate(
      { eventId, code: code.code, shared },
      {
        onSuccess: () => {
          if (copied) toast.success('Enlace copiado');
        },
      },
    );
  }

  function saveName(code: InvitationCode, name: string) {
    const previous = code.sharedWith ?? '';
    if (name === previous) return;
    patch(code.code, { sharedWith: name || null });
    setCodeSharedWith.mutate(
      { eventId, code: code.code, sharedWith: name },
      { onError: () => patch(code.code, { sharedWith: previous || null }) },
    );
  }

  const setCodesShared = trpc.organizer.setCodesShared.useMutation();

  function shareMany(
    selectedCodes: InvitationCode[],
    name: string,
    copied: boolean,
  ) {
    const previous = new Map(selectedCodes.map((c) => [c.code, c]));
    for (const c of selectedCodes) {
      patch(c.code, { shared: true, ...(name ? { sharedWith: name } : {}) });
    }
    setCodesShared.mutate(
      {
        eventId,
        codes: selectedCodes.map((c) => c.code),
        sharedWith: name || undefined,
      },
      {
        onSuccess: (updated) => {
          const stillMine = new Set(updated.map((u) => u.code));
          const lost = selectedCodes.filter((c) => !stillMine.has(c.code));
          if (lost.length > 0) {
            for (const c of lost) {
              patch(c.code, { shared: false, sharedWith: c.sharedWith });
            }
            toast.error(
              lost.length === 1
                ? `El código #${lost[0].shortId} ya no es tuyo (lo redistribuyeron o ya se usó). No lo compartas: actualizamos la lista.`
                : `Los códigos ${lost.map((c) => `#${c.shortId}`).join(', ')} ya no son tuyos (los redistribuyeron o ya se usaron). No los compartas: actualizamos la lista.`,
            );
            router.refresh();
            return;
          }
          if (copied) toast.success('Enlaces copiados');
        },
        onError: () => {
          for (const c of previous.values()) {
            patch(c.code, { shared: c.shared, sharedWith: c.sharedWith });
          }
          toast.error('No se pudieron marcar como compartidos');
        },
      },
    );
  }

  // Un código usado cuenta como compartido aunque no lo hayan marcado.
  const pending = codes.filter((c) => !c.shared && c.usedBy === null);
  const shared = codes.filter((c) => c.shared || c.usedBy !== null);

  return { codes, pending, shared, setShared, saveName, shareMany };
}
