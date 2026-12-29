import type { ThemeChoice } from '../theme';
import { TermsBody } from './TermsBody';
import { ThemeControl } from './ThemeControl';

export function AboutView({
  acceptedVersion,
  theme,
  onTheme,
  onClose,
}: {
  acceptedVersion: string | null;
  theme: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="flex h-full min-h-0 items-start justify-center overflow-y-auto bg-[var(--ns-bg)] px-6 py-10"
      data-about-view
    >
      <div className="w-full max-w-3xl">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold tracking-wide text-[var(--ns-brass)]">NodeStudio</p>
          <div className="flex items-center gap-3">
            <ThemeControl choice={theme} onChoice={onTheme} />
            <button
              type="button"
              data-about-close
              className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
        <h1 className="mt-3 text-3xl font-semibold tracking-wide">About</h1>
        <p className="mt-2 text-sm text-[var(--ns-muted)]">
          NodeStudio is a desktop app for filament prints, resin prints, mill jobs, and laser jobs. Meshy is the
          design assistant.
        </p>
        <div className="mt-6 rounded border border-[var(--ns-line)] bg-[var(--ns-panel)] p-4">
          <TermsBody acceptedVersion={acceptedVersion} />
        </div>
      </div>
    </div>
  );
}
