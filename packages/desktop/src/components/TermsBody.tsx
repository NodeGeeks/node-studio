import {
  GROK_DISCLAIMER,
  TERMS_AGREE_LINE,
  TERMS_INTRO,
  TERMS_SECTIONS,
  TERMS_TITLE,
  TERMS_VERSION,
} from '../terms';

export function TermsBody({ acceptedVersion }: { acceptedVersion?: string | null }) {
  return (
    <div className="space-y-4 text-sm leading-6 text-[var(--ns-text)]" data-terms-body>
      <div>
        <h2 className="text-lg font-semibold tracking-wide">{TERMS_TITLE}</h2>
        <p className="mt-1 text-xs text-[var(--ns-muted)]" data-terms-version={TERMS_VERSION}>
          Terms version {TERMS_VERSION}
        </p>
        {acceptedVersion !== undefined ? (
          <p className="mt-1 text-xs text-[var(--ns-muted)]" data-accepted-terms-version={acceptedVersion ?? ''}>
            {acceptedVersion
              ? `Accepted terms version ${acceptedVersion}`
              : 'No terms version has been accepted on this computer.'}
          </p>
        ) : null}
      </div>
      <p>{TERMS_INTRO}</p>
      <p>{TERMS_AGREE_LINE}</p>
      {TERMS_SECTIONS.map((section) => (
        <section key={section.heading}>
          <h3 className="font-semibold">{section.heading}</h3>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph} className="mt-2 text-[var(--ns-muted)]">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
      <section>
        <h3 className="font-semibold">Disclaimer</h3>
        <p className="mt-2 text-[var(--ns-muted)]" data-grok-disclaimer>
          {GROK_DISCLAIMER}
        </p>
      </section>
    </div>
  );
}
