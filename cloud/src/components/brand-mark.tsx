/**
 * The ACode mark (from the Adeloop logo files): four strokes forming two nested
 * chevrons, drawn in currentColor so it reads on light and dark grounds alike.
 * The same drawing as public/favicon.svg and the desktop's friday-mark.ts.
 * (The phone shell carries the same paths inline in MobileShell.tsx.)
 */
export function BrandMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={className} fill="currentColor">
      <path d="M6.1 74.6L45 25.4L44.4 36.6L14.9 74.9ZM24.3 74.9L44.4 48.6L45 48.6L44.7 59.1L32.3 74.9ZM55.6 58.2L56.3 48.6L76.4 74.9L68.4 74.9ZM55.6 35.4L56.3 24.9L94 74.9L85.7 74.9Z" />
    </svg>
  );
}
