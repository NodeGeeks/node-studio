import { useEffect, useState } from 'react';
import { monitorLabel, parseCameraUrl, type PrinterMonitorState } from '../printer/moonraker';
import {
  defaultPort,
  isPrinterProtocol,
  printerProtocols,
  protocolLabel,
  type DiscoveredPrinter,
  type PrinterProtocol,
} from '../printer/types';
import type { PrinterLink } from '../machine-state';

function snapshotSrc(url: string, tick: number): string {
  const parsed = new URL(url);
  parsed.searchParams.set('nodestudio', String(tick));
  return parsed.toString();
}

function CameraView({ url, snapshot }: { url: string; snapshot: string | null }) {
  const parsed = url.startsWith('data:image/') ? { ok: true as const, url, kind: 'snapshot' as const } : parseCameraUrl(url);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setFailed(false);
    setTick(0);
  }, [url, snapshot]);
  useEffect(() => {
    if (snapshot || !parsed.ok || parsed.kind !== 'snapshot' || parsed.url.startsWith('data:')) return undefined;
    const timer = window.setInterval(() => setTick((current) => current + 1), 2_000);
    return () => window.clearInterval(timer);
  }, [parsed.ok, parsed.ok ? parsed.kind : '', parsed.ok ? parsed.url : '', snapshot]);

  const shown = snapshot ?? (parsed.ok ? (parsed.kind === 'snapshot' && !parsed.url.startsWith('data:') ? snapshotSrc(parsed.url, tick) : parsed.url) : '');
  if (!shown) return <p className="break-words text-xs text-[var(--ns-muted)]">No camera</p>;
  if (failed) return <p className="break-words text-xs text-[var(--ns-error)]">Camera offline</p>;
  return (
    <img
      src={shown}
      alt="Printer camera"
      className="h-24 w-full rounded border border-[var(--ns-line)] object-cover"
      onError={() => setFailed(true)}
    />
  );
}

function protocolHelp(protocol: PrinterProtocol): string {
  if (protocol === 'moonraker') {
    return 'Klipper on the LAN, including stock Elegoo Neptune 4 and OrangeStorm on port 7125. Elegoo Link was not bundled: it is a C++ SDK, and a native addon is not practical in this Linux Electron tree. No cloud account.';
  }
  if (protocol === 'prusalink') {
    return 'LAN HTTP with the printer login. Uploads a Prusa SL1 archive or FDM G-code and starts it. Username is often maker.';
  }
  if (protocol === 'octoprint') return 'LAN HTTP. The API key stays in the desktop process. Uploads G-code and starts it.';
  if (protocol === 'bambu') {
    return 'LAN MQTT through bambu-js. Status can be read with the access code. Print, pause, and resume need LAN Only Mode and Developer Mode. Without both, firmware since early 2025 ignores those commands. Bambu starts a sliced 3MF; NodeStudio FDM G-code can be uploaded and is not started.';
  }
  if (protocol === 'sdcp') {
    return 'ChiTu resin boards. Discovery uses UDP 3000, status uses WebSocket 3030. An SL1 archive is for Prusa, not ChiTu, so resin is not uploaded.';
  }
  return 'LAN Mode on newer Anycubic FDM printers. The desktop process speaks the handshake and MQTT. Python is not bundled. Turn on LAN Mode. Kobra 2 and earlier do not use this handshake.';
}

function keyLabel(protocol: PrinterProtocol): string | null {
  if (protocol === 'octoprint') return 'API key';
  if (protocol === 'prusalink') return 'Password';
  if (protocol === 'bambu') return 'Access code';
  return null;
}

export function PrinterMonitor({
  link,
  monitor,
  watching,
  resin,
  canSend,
  sending,
  cameraSnapshot,
  discovered,
  simple = false,
  onLink,
  onConnect,
  onDisconnect,
  onDiscover,
  onSend,
  onPause,
  onResume,
}: {
  link: PrinterLink;
  monitor: PrinterMonitorState;
  watching: boolean;
  resin: boolean;
  canSend: boolean;
  sending: boolean;
  cameraSnapshot: string | null;
  discovered: DiscoveredPrinter[];
  simple?: boolean;
  onLink: (link: PrinterLink) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onDiscover: () => void;
  onSend: () => void;
  onPause: () => void;
  onResume: () => void;
}) {
  const [connectOpen, setConnectOpen] = useState(!simple);
  const [optionsOpen, setOptionsOpen] = useState(!simple);
  const hostReady = link.host.trim().length > 0;
  const manual = parseCameraUrl(link.cameraUrl);
  const cameraMessage = link.cameraUrl.trim().length > 0 && !manual.ok ? manual.message : null;
  const cameraUrl = manual.ok ? manual.url : (monitor.cameraUrl ?? '');
  const sendLabel = resin && link.protocol === 'prusalink' ? 'Send SL1' : 'Send print';
  const showSend = link.protocol === 'prusalink' ? true : !resin && link.protocol !== 'sdcp';

  if (simple && !connectOpen) {
    return (
      <section className="space-y-2">
        <button
          type="button"
          data-connect-printer
          className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
          onClick={() => setConnectOpen(true)}
        >
          Connect a printer
        </button>
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]">Optional. You can export the file and skip this.</p>
      </section>
    );
  }

  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Printer connection</h3>
        {simple ? (
          <p className="mt-1 text-xs leading-relaxed text-[var(--ns-muted)]">
            {resin
              ? 'Enter the printer address if this printer can take the resin file. Otherwise export SL1.'
              : 'Enter the printer address on this network, then Connect.'}
          </p>
        ) : (
          <p className="mt-1 text-xs leading-relaxed text-[var(--ns-muted)]">{protocolHelp(link.protocol)}</p>
        )}
      </div>
      {simple && !optionsOpen ? (
        <button
          type="button"
          className="text-xs text-[var(--ns-brass)]"
          onClick={() => setOptionsOpen(true)}
        >
          More connection options
        </button>
      ) : (
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Connection</span>
        <select
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Printer connection"
          value={link.protocol}
          onChange={(event) => {
            const protocol = event.target.value;
            if (!isPrinterProtocol(protocol)) return;
            onLink({ ...link, protocol, port: defaultPort(protocol) });
          }}
        >
          {printerProtocols.map((protocol) => (
            <option key={protocol} value={protocol}>
              {protocolLabel(protocol)}
            </option>
          ))}
        </select>
      </label>
      )}
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Host</span>
        <input
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Printer host"
          placeholder="192.168.1.40"
          value={link.host}
          onChange={(event) => onLink({ ...link, host: event.target.value })}
        />
      </label>
      {simple && !optionsOpen ? null : (
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Port</span>
        <input
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Printer port"
          type="number"
          min={1}
          max={65535}
          step={1}
          value={link.port}
          onChange={(event) => {
            const port = Number(event.target.value);
            if (Number.isInteger(port)) onLink({ ...link, port });
          }}
        />
      </label>
      )}
      {link.protocol === 'prusalink' ? (
        <label className="block">
          <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Username</span>
          <input
            className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
            aria-label="PrusaLink username"
            placeholder="maker"
            value={link.username}
            onChange={(event) => onLink({ ...link, username: event.target.value })}
          />
        </label>
      ) : null}
      {link.protocol === 'bambu' ? (
        <label className="block">
          <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Serial</span>
          <input
            className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
            aria-label="Bambu serial"
            value={link.serial}
            onChange={(event) => onLink({ ...link, serial: event.target.value })}
          />
        </label>
      ) : null}
      {keyLabel(link.protocol) ? (
        <label className="block">
          <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">{keyLabel(link.protocol)}</span>
          <input
            className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
            aria-label={keyLabel(link.protocol) ?? 'Printer key'}
            type="password"
            value={link.apiKey}
            onChange={(event) => onLink({ ...link, apiKey: event.target.value })}
          />
        </label>
      ) : null}
      {link.protocol === 'sdcp' ? (
        <div className="space-y-1">
          <button
            type="button"
            className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)]"
            onClick={onDiscover}
          >
            Discover
          </button>
          {discovered.map((printer) => (
            <button
              key={printer.mainboardId || printer.host}
              type="button"
              className="block w-full rounded border border-[var(--ns-line)] px-2 py-1 text-left text-xs text-[var(--ns-text)]"
              onClick={() => onLink({ ...link, host: printer.host, port: 3030 })}
            >
              {printer.name} · {printer.model || 'SDCP'} · {printer.host}
            </button>
          ))}
        </div>
      ) : null}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_5.5rem] items-start gap-2">
        <div>
          <p className="text-sm text-[var(--ns-text)]" data-printer-connection={monitor.connection} data-printer-activity={monitor.activity}>
            {monitorLabel(monitor)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--ns-muted)]" data-printer-detail>
            {monitor.detail}
          </p>
          {monitor.connection === 'connected' &&
          (monitor.activity === 'printing' || monitor.activity === 'paused') &&
          monitor.progress !== null ? (
            <div className="mt-2 h-1.5 overflow-hidden rounded bg-[var(--ns-line)]" data-print-progress={monitor.progress}>
              <div className="h-full bg-[var(--ns-lime)]" style={{ width: `${Math.round(monitor.progress * 100)}%` }} />
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              data-printer-connect
              className="rounded border border-[var(--ns-brass)] px-2.5 py-1 text-sm text-[var(--ns-brass)] disabled:opacity-40"
              disabled={!hostReady}
              onClick={onConnect}
            >
              Connect
            </button>
            <button
              type="button"
              className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] disabled:opacity-40"
              disabled={!watching && monitor.connection === 'disconnected'}
              onClick={onDisconnect}
            >
              Disconnect
            </button>
            {showSend ? (
              <button
                type="button"
                data-send-print
                className="rounded border border-[var(--ns-brass)] px-2.5 py-1 text-sm text-[var(--ns-brass)] disabled:opacity-40"
                disabled={!canSend || monitor.connection !== 'connected' || sending}
                onClick={onSend}
              >
                {sending ? 'Sending…' : sendLabel}
              </button>
            ) : null}
            {monitor.connection === 'connected' && monitor.activity === 'printing' ? (
              <button type="button" data-pause-print className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)]" onClick={onPause}>
                Pause
              </button>
            ) : null}
            {monitor.connection === 'connected' && monitor.activity === 'paused' ? (
              <button type="button" data-resume-print className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)]" onClick={onResume}>
                Resume
              </button>
            ) : null}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--ns-muted)]" data-print-note>
            {link.protocol === 'sdcp'
              ? 'Status and camera only. A Prusa SL1 file is not sent to a ChiTu printer.'
              : resin && link.protocol !== 'prusalink'
                ? 'Resin stays on this computer unless the connection is PrusaLink.'
                : monitor.connection === 'disconnected'
                  ? 'Connect before sending. A disconnected host does not start a print.'
                  : canSend
                    ? resin
                      ? 'Send SL1 uploads the Prusa archive and starts it.'
                      : 'Send print uploads this FDM file and starts it when the printer accepts that file.'
                    : resin
                      ? 'Slice the resin mesh, then send the SL1 archive.'
                      : 'Slice an FDM file, then send it.'}
          </p>
        </div>
        <CameraView url={cameraUrl} snapshot={cameraSnapshot} />
      </div>
      {monitor.cameraNote && !cameraSnapshot && !manual.ok ? (
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]">{monitor.cameraNote}</p>
      ) : null}
      {simple && !optionsOpen ? null : (
        <>
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Camera URL</span>
        <input
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Camera URL"
          placeholder="http://192.168.1.40/webcam/?action=stream"
          value={link.cameraUrl}
          onChange={(event) => onLink({ ...link, cameraUrl: event.target.value })}
        />
      </label>
      {cameraMessage ? <p className="text-xs text-[var(--ns-error)]">{cameraMessage}</p> : null}
      <p className="text-xs text-[var(--ns-muted)]">MJPEG or a snapshot. Shown beside the monitor. A dead camera stays on this panel.</p>
        </>
      )}
    </section>
  );
}
