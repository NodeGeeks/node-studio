import type { DesktopConfig } from '../node-studio-api';
import type { StoredSession } from '../auth/session';

function Chip({ children, onClick, disabled }: { children: string; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] enabled:hover:border-[var(--ns-brass)] disabled:opacity-40"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function AuthStatus({
  config,
  bypass,
  session,
  error,
  onSignIn,
  onSignOut,
  onBypass,
  onLeaveBypass,
  plain = false,
}: {
  config: DesktopConfig;
  bypass: boolean;
  session: StoredSession | null;
  error: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onBypass: () => void;
  onLeaveBypass: () => void;
  plain?: boolean;
}) {
  const local = config.api === 'mock' || bypass;
  const mode = local ? 'local-bypass' : session ? 'signed-in' : 'signed-out';
  const bypassTitle =
    config.notice ??
    'Local bypass is on. Sign-in is skipped and Meshy stays on this computer.';

  if (plain && mode === 'local-bypass' && config.api !== 'live') {
    return <div className="flex max-w-xl flex-wrap items-center gap-2" data-auth-mode={mode} />;
  }

  return (
    <div className="flex max-w-xl flex-wrap items-center gap-2" data-auth-mode={mode}>
      {mode === 'local-bypass' ? (
        <>
          {plain ? null : (
          <span
            className="rounded border border-[var(--ns-brass)] px-2 py-1 text-xs font-semibold tracking-wide text-[var(--ns-brass)]"
            title={bypassTitle}
          >
            Local bypass
          </span>
          )}
          {config.api === 'live' ? <Chip onClick={onLeaveBypass}>Use AWS sign-in</Chip> : null}
        </>
      ) : null}
      {mode === 'signed-in' ? (
        <>
          <span className="text-xs text-[var(--ns-muted)]">{session?.email ?? 'Signed in'}</span>
          <Chip onClick={onSignOut}>Sign out</Chip>
        </>
      ) : null}
      {mode === 'signed-out' ? (
        <>
          <Chip onClick={onSignIn} disabled={config.signIn !== 'pkce'}>
            Sign in
          </Chip>
          <Chip onClick={onBypass}>Use local bypass</Chip>
        </>
      ) : null}
      {error ? <span className="text-xs text-[var(--ns-error)]">{error}</span> : null}
      {!error && config.notice && mode !== 'signed-in' ? (
        <span className="text-xs text-[var(--ns-muted)]">{config.notice}</span>
      ) : null}
    </div>
  );
}
