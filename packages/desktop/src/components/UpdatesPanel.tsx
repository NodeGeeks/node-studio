import type { UpdateStatus } from '../updates';

export function UpdatesPanel({
  lookOnOpen,
  status,
  busy,
  onLookOnOpen,
  onCheck,
  onDownload,
  onInstall,
  onOpenRelease,
  onClose,
}: {
  lookOnOpen: boolean;
  status: UpdateStatus | null;
  busy: boolean;
  onLookOnOpen: (next: boolean) => void;
  onCheck: () => void;
  onDownload: () => void;
  onInstall: () => void;
  onOpenRelease: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="absolute right-0 z-30 mt-1 w-80 rounded border border-[#3a342c] bg-[#1c1915] p-3 shadow-lg"
      data-updates-panel
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-[#f4efe6]">Updates</p>
        <button type="button" className="text-xs text-[#c4a36a]" onClick={onClose}>
          Close
        </button>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm text-[#f4efe6]">
        <input
          type="checkbox"
          className="mt-1"
          data-update-look
          checked={lookOnOpen}
          onChange={(event) => onLookOnOpen(event.target.checked)}
        />
        <span>
          Look for a new version when NodeStudio opens
          <span className="mt-1 block text-xs text-[#b3a89a]">
            Off until you turn it on. NodeStudio asks before downloading or installing.
          </span>
        </span>
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          data-update-check
          disabled={busy}
          className="rounded border border-[#3a342c] px-2.5 py-1 text-sm text-[#f4efe6] enabled:hover:border-[#c4a36a] disabled:opacity-40"
          onClick={onCheck}
        >
          Check for updates
        </button>
        {status?.canDownload ? (
          <button
            type="button"
            disabled={busy}
            className="rounded border border-[#3a342c] px-2.5 py-1 text-sm text-[#f4efe6] enabled:hover:border-[#c4a36a] disabled:opacity-40"
            onClick={onDownload}
          >
            Download
          </button>
        ) : null}
        {status?.canInstall ? (
          <button
            type="button"
            disabled={busy}
            className="rounded border border-[#3a342c] px-2.5 py-1 text-sm text-[#f4efe6] enabled:hover:border-[#c4a36a] disabled:opacity-40"
            onClick={onInstall}
          >
            Install and restart
          </button>
        ) : null}
        {status?.canOpenRelease ? (
          <button
            type="button"
            disabled={busy}
            className="rounded border border-[#3a342c] px-2.5 py-1 text-sm text-[#f4efe6] enabled:hover:border-[#c4a36a] disabled:opacity-40"
            onClick={onOpenRelease}
          >
            Open download page
          </button>
        ) : null}
      </div>
      {status?.message ? (
        <p className="mt-3 text-xs text-[#b3a89a]" data-update-status>
          {status.message}
        </p>
      ) : (
        <p className="mt-3 text-xs text-[#b3a89a]" data-update-status>
          {lookOnOpen ? 'NodeStudio will look when it opens.' : 'Looking for a new version is off.'}
        </p>
      )}
    </div>
  );
}
