import { useEffect, useState } from 'react';
import {
  monitorLabel,
  parseCameraUrl,
  type PrinterMonitorState,
} from '../printer/moonraker';
import type { PrinterLink } from '../machine-state';

function snapshotSrc(url: string, tick: number): string {
  const parsed = new URL(url);
  parsed.searchParams.set('nodestudio', String(tick));
  return parsed.toString();
}

function CameraView({ url }: { url: string }) {
  const parsed = parseCameraUrl(url);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setFailed(false);
    setTick(0);
  }, [url]);
  useEffect(() => {
    if (!parsed.ok || parsed.kind !== 'snapshot') return undefined;
    const timer = window.setInterval(() => setTick((current) => current + 1), 2_000);
    return () => window.clearInterval(timer);
  }, [parsed.ok, parsed.ok ? parsed.kind : '', parsed.ok ? parsed.url : '']);

  if (!parsed.ok) return <p className="break-words text-xs text-[#b3a89a]">No camera</p>;
  if (failed) return <p className="break-words text-xs text-[#e07a5f]">Camera offline</p>;
  const src = parsed.kind === 'snapshot' ? snapshotSrc(parsed.url, tick) : parsed.url;
  return (
    <img
      src={src}
      alt="Printer camera"
      className="h-24 w-full rounded border border-[#3a342c] object-cover"
      onError={() => setFailed(true)}
    />
  );
}

export function PrinterMonitor({
  link,
  monitor,
  watching,
  onLink,
  onConnect,
  onDisconnect,
}: {
  link: PrinterLink;
  monitor: PrinterMonitorState;
  watching: boolean;
  onLink: (link: PrinterLink) => void;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const camera = parseCameraUrl(link.cameraUrl);
  const cameraMessage = link.cameraUrl.trim().length > 0 && !camera.ok ? camera.message : null;

  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#b3a89a]">Moonraker</h3>
        <p className="mt-1 text-xs leading-relaxed text-[#b3a89a]">Klipper on the LAN. No cloud account.</p>
      </div>
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[#b3a89a]">Host</span>
        <input
          className="w-full rounded border border-[#3a342c] bg-[#14120f] px-2 py-1.5 text-sm text-[#f4efe6] outline-none focus:border-[#c4a36a]"
          aria-label="Printer host"
          placeholder="192.168.1.40"
          value={link.host}
          onChange={(event) => onLink({ ...link, host: event.target.value })}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[#b3a89a]">Port</span>
        <input
          className="w-full rounded border border-[#3a342c] bg-[#14120f] px-2 py-1.5 text-sm text-[#f4efe6] outline-none focus:border-[#c4a36a]"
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
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_5.5rem] items-start gap-2">
        <div>
          <p className="text-sm text-[#f4efe6]" data-printer-connection={monitor.connection} data-printer-activity={monitor.activity}>
            {monitorLabel(monitor)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[#b3a89a]">{monitor.detail}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="rounded border border-[#c4a36a] px-2.5 py-1 text-sm text-[#c4a36a]"
              onClick={onConnect}
            >
              Connect
            </button>
            <button
              type="button"
              className="rounded border border-[#3a342c] px-2.5 py-1 text-sm text-[#f4efe6] disabled:opacity-40"
              disabled={!watching && monitor.connection === 'disconnected'}
              onClick={onDisconnect}
            >
              Disconnect
            </button>
          </div>
        </div>
        <CameraView url={camera.ok ? camera.url : ''} />
      </div>
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[#b3a89a]">Camera URL</span>
        <input
          className="w-full rounded border border-[#3a342c] bg-[#14120f] px-2 py-1.5 text-sm text-[#f4efe6] outline-none focus:border-[#c4a36a]"
          aria-label="Camera URL"
          placeholder="http://192.168.1.40/webcam/?action=stream"
          value={link.cameraUrl}
          onChange={(event) => onLink({ ...link, cameraUrl: event.target.value })}
        />
      </label>
      {cameraMessage ? <p className="text-xs text-[#e07a5f]">{cameraMessage}</p> : null}
      <p className="text-xs text-[#b3a89a]">MJPEG or a snapshot. Shown beside the monitor. A dead camera stays on this panel.</p>
    </section>
  );
}
