import { Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return (
    <div
      aria-busy='true'
      aria-live='polite'
      className='flex min-w-0 flex-col gap-4 p-4'
    >
      <span className='sr-only'>Cargando tablero</span>
      <Skeleton className='h-9 w-56' />
      <Skeleton className='h-9 w-full md:w-80' />
      <div className='flex min-w-0 gap-4'>
        <Skeleton className='h-96 w-full md:flex-1' />
        <Skeleton className='hidden h-96 min-w-0 flex-1 md:block' />
        <Skeleton className='hidden h-96 min-w-0 flex-1 lg:block' />
      </div>
    </div>
  );
}
