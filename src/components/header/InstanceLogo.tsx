import Link from 'next/link';

import { useInstance } from '@/components/instance/InstanceProvider';
import { cn } from '@/lib/utils';

function InstanceLogo({ size }: { size: 'sm' | 'lg' }) {
  const { name, faviconUrl } = useInstance();
  const [firstWord, ...rest] = name.split(' ');
  const iconUrl = faviconUrl?.trim() || null;

  return (
    <Link
      href='/'
      title={name}
      className={cn(
        'flex min-w-0 items-center font-bold',
        // Con 5rem de alto de línea el texto no entraba en la barra de 4rem.
        size === 'sm' ? 'gap-2 leading-tight' : 'gap-4 leading-20',
        size === 'sm'
          ? 'text-2xl md:text-3xl'
          : 'text-[1.5rem] md:text-[2.5rem] lg:text-[4rem]',
      )}
    >
      {iconUrl && (
        <img
          src={iconUrl}
          alt=''
          className={cn(
            'shrink-0 object-contain',
            size === 'sm' ? 'size-9' : 'size-16',
          )}
        />
      )}
      {/* Un nombre de productora largo se corta con "…" en vez de empujar el
          header fuera de la pantalla. */}
      {/* El color va en el span de afuera para que el "…" se vea sobre la
          barra oscura (si no, toma el color del link y queda casi negro). */}
      <span
        className={cn('min-w-0 text-on-accent', size === 'sm' && 'truncate')}
      >
        <span className='text-brand'>{firstWord}</span>
        {rest.length > 0 && ` ${rest.join(' ')}`}
      </span>
    </Link>
  );
}

export default InstanceLogo;
