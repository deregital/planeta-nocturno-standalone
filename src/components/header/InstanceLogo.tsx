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
          ? 'text-lg md:text-2xl'
          : 'text-[1.5rem] md:text-[2.5rem] lg:text-[4rem]',
      )}
    >
      {iconUrl && (
        <img
          src={iconUrl}
          alt=''
          className={cn(
            'shrink-0 object-contain',
            size === 'sm' ? 'size-8' : 'size-16',
          )}
        />
      )}
      {/* El nombre de la productora se ve siempre completo: en la barra va
          más chico y, si es largo, corta línea (dos de text-lg entran en los
          4rem de la barra). Nunca con "…". */}
      <span className='min-w-0 break-words text-on-accent'>
        <span className='text-brand'>{firstWord}</span>
        {rest.length > 0 && ` ${rest.join(' ')}`}
      </span>
    </Link>
  );
}

export default InstanceLogo;
