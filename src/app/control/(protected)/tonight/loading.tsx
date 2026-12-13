/** Mientras se leen las productoras: la forma de la página, sin números. */
export default function TonightLoading() {
  return (
    <div className='min-w-0 space-y-6' aria-busy='true'>
      <div className='space-y-2'>
        <div className='h-4 w-24 animate-pulse rounded bg-gray-200' />
        <div className='h-8 w-40 animate-pulse rounded bg-gray-200' />
        <div className='h-4 w-full max-w-md animate-pulse rounded bg-gray-200' />
      </div>
      <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className='h-24 animate-pulse rounded-xl bg-gray-200'
          />
        ))}
      </div>
      <div className='grid gap-3 md:grid-cols-2 xl:grid-cols-3'>
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className='h-64 animate-pulse rounded-xl bg-gray-200'
          />
        ))}
      </div>
    </div>
  );
}
