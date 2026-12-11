/**
 * The ACode mark: an emerald tile with a white A. Used on the landing page,
 * dashboard, and sign-in so the whole web product reads as one thing.
 * (The phone shell carries the same drawing inline in MobileShell.tsx.)
 */
export function BrandMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <rect width="24" height="24" rx="6" fill="#059669" />
      <path d="M12 5.5 18.5 18.5h-2.6l-1.4-3h-5l-1.4 3H5.5L12 5.5Zm0 4.6-1.7 3.4h3.4L12 10.1Z" fill="#fff" />
    </svg>
  );
}
