/** Isotipo de PayPal (las dos P superpuestas). */
export function PayPal({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox='0 0 24 24'
      xmlns='http://www.w3.org/2000/svg'
      aria-hidden
    >
      <path
        d='M7.08 22.03H3.57a.6.6 0 0 1-.6-.7L5.79 3.05A.98.98 0 0 1 6.76 2.2h6.5c3.29 0 5.36 1.66 4.82 4.98-.62 3.86-3.12 5.62-6.66 5.62H9.34a.98.98 0 0 0-.97.83z'
        fill='#003087'
      />
      <path
        d='M18.45 7.1c-.7 3.97-3.3 5.98-7.1 5.98H9.7a.98.98 0 0 0-.97.83l-1.25 7.94-.2 1.25a.52.52 0 0 0 .52.6h3.26a.86.86 0 0 0 .85-.72l.03-.18.68-4.33.04-.24a.86.86 0 0 1 .85-.72h.54c3.45 0 6.15-1.4 6.94-5.46.33-1.7.16-3.11-.54-4.11a3.3 3.3 0 0 0-1-.84z'
        fill='#009CDE'
      />
    </svg>
  );
}
