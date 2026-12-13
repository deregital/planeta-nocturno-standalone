/** Mientras se lee la noche: la forma de la página, sin números. */
export default function NightLoading() {
  return (
    <div className='mx-auto min-w-0 max-w-4xl space-y-6' aria-busy='true'>
      <div className='space-y-2'>
        <div className='h-4 w-32 animate-pulse rounded bg-gray-200' />
        <div className='h-8 w-full max-w-sm animate-pulse rounded bg-gray-200' />
        <div className='h-4 w-56 animate-pulse rounded bg-gray-200' />
      </div>
      <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className='h-24 animate-pulse rounded-xl bg-gray-200'
          />
        ))}
      </div>
      <div className='h-96 animate-pulse rounded-xl bg-gray-200' />
    </div>
  );
}
