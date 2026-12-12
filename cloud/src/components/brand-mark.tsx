/**
 * The ACode mark (from the Adeloop logo files): four strokes forming two nested
 * chevrons, drawn in currentColor so it reads on light and dark grounds alike.
 * The same drawing as public/favicon.svg and the desktop's friday-mark.ts.
 * (The phone shell carries the same paths inline in MobileShell.tsx.)
 */
export function BrandMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={className} fill="currentColor">
      <path d="M46 27 L51 27 L30 72 L18 72 Z M46 46 L50 46 L38 72 L30 72 Z M54 27 L49 27 L70 72 L82 72 Z M54 46 L50 46 L62 72 L70 72 Z" />
    </svg>
  );
}
