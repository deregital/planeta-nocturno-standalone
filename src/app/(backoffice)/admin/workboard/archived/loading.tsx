import { Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return (
    <div
      aria-busy='true'
      aria-live='polite'
      className='flex min-w-0 flex-col gap-4 p-4'
    >
      <span className='sr-only'>Cargando archivados</span>
      <Skeleton className='h-9 w-56' />
      <Skeleton className='h-9 w-full md:w-80' />
      <Skeleton className='h-96 w-full' />
    </div>
  );
}
