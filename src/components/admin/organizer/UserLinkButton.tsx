import { Link2 } from 'lucide-react';

import { type UserLinkView, userLinkDisplayName } from '@/lib/links/user-links';
import { cn } from '@/lib/utils';

/**
 * Un enlace del usuario como botón cuadrado con el ícono del sitio (el que se
 * leyó al guardarlo). Sin ícono, uno genérico de enlace.
 */
export default function UserLinkButton({
  link,
  className,
}: {
  link: UserLinkView;
  className?: string;
}) {
  const name = userLinkDisplayName(link);
  return (
    <a
      href={link.url}
      target='_blank'
      rel='noopener noreferrer'
      aria-label={name}
      title={name}
      className={cn(
        'bg-white hover:bg-gray-200 size-8 shrink-0 inline-flex items-center justify-center border border-black rounded-sm transition overflow-hidden',
        className,
      )}
    >
      {link.icon ? (
        // eslint-disable-next-line @next/next/no-img-element -- data URL guardado en la base
        <img src={link.icon} alt='' className='size-5 object-contain' />
      ) : (
        <Link2 className='size-5 text-black' aria-hidden />
      )}
    </a>
  );
}
