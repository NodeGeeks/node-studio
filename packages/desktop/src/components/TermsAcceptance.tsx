import { useState } from 'react';
import {
  ACCEPTANCE_BODY,
  ACCEPTANCE_CHECKBOX,
  ACCEPTANCE_PROMPT,
  ACCEPTANCE_TITLE,
} from '../terms';
import type { ThemeChoice } from '../theme';
import { TermsBody } from './TermsBody';
import { ThemeControl } from './ThemeControl';

export function TermsAcceptance({
  theme,
  onTheme,
  onAgree,
  onDecline,
}: {
  theme: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
  onAgree: () => void;
  onDecline: () => void;
}) {
  const [checked, setChecked] = useState(false);

  return (
    <div
      className="flex h-full min-h-0 items-start justify-center overflow-y-auto bg-[var(--ns-bg)] px-6 py-10"
      data-terms-acceptance
    >
      <div className="w-full max-w-3xl">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold tracking-wide text-[var(--ns-brass)]">NodeStudio</p>
          <ThemeControl choice={theme} onChoice={onTheme} />
        </div>
        <h1 className="mt-3 text-3xl font-semibold tracking-wide">{ACCEPTANCE_TITLE}</h1>
        <p className="mt-2 text-sm text-[var(--ns-muted)]">{ACCEPTANCE_BODY}</p>
        <p className="mt-2 text-sm text-[var(--ns-muted)]">{ACCEPTANCE_PROMPT}</p>
        <div className="mt-6 max-h-[min(28rem,50vh)] overflow-y-auto rounded border border-[var(--ns-line)] bg-[var(--ns-panel)] p-4">
          <TermsBody />
        </div>
        <label className="mt-5 flex items-start gap-2 text-sm text-[var(--ns-text)]">
          <input
            type="checkbox"
            className="mt-1"
            data-terms-checkbox
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          <span>{ACCEPTANCE_CHECKBOX}</span>
        </label>
        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            data-terms-agree
            disabled={!checked}
            className="rounded border border-[var(--ns-brass)] bg-[var(--ns-accent)] px-4 py-2 text-sm text-[var(--ns-text)] enabled:hover:border-[var(--ns-text)] disabled:opacity-40"
            onClick={() => {
              if (!checked) return;
              onAgree();
            }}
          >
            Agree
          </button>
          <button
            type="button"
            data-terms-decline
            className="rounded border border-[var(--ns-line)] px-4 py-2 text-sm text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
            onClick={onDecline}
          >
            Decline
          </button>
        </div>
      </div>
    </div>
  );
}
