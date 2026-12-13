import { toast } from 'sonner';

import LinksModal from '@/components/admin/organizer/LinksModal';
import UserLinkButton from '@/components/admin/organizer/UserLinkButton';
import { MercadoPago } from '@/components/icons/MercadoPago';
import { Can } from '@/components/rbac/Can';
import { type UserLinkView } from '@/lib/links/user-links';

interface OrganizerLinksParams {
  mercadopago?: string | null;
  links?: UserLinkView[];
  organizerId?: string;
  /** self: el usuario edita sus propios enlaces desde Mis datos. */
  mode?: 'organizer' | 'self';
}

export default function OrganizerLinks({
  mercadopago,
  links = [],
  organizerId,
  mode = 'organizer',
}: OrganizerLinksParams) {
  return (
    <div className='flex flex-wrap justify-center items-center gap-4 [&>a]:w-9 [&>a]:h-9 [&>a]:inline-flex [&>a]:items-center [&>a]:cursor-pointer [&>a]:justify-center [&>a]:border [&>a]:border-black [&>a]:rounded-sm [&>a]:transition'>
      {mercadopago && (
        <a
          aria-label='MercadoPago'
          className='text-white bg-[#00BCFF] hover:bg-[#00BCFF]/75'
          onClick={async () => {
            await navigator.clipboard
              .writeText(mercadopago)
              .then(() => toast.success('Mercado Pago copiado al portapapeles'))
              .catch(() =>
                toast.error('Error al copiar Mercado Pago al portapapeles'),
              );
          }}
        >
          <MercadoPago />
        </a>
      )}
      {links.map((link) => (
        <UserLinkButton key={link.id} link={link} />
      ))}
      <Can
        permission={mode === 'self' ? 'profile:update' : 'organizers:update'}
      >
        <LinksModal
          mode={mode}
          organizerId={organizerId}
          mercadopago={mercadopago}
          links={links}
        />
      </Can>
    </div>
  );
}
