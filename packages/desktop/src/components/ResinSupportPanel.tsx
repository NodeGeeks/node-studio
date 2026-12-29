import type { ResinSupportPlan, ResinSupportSettings, ResinSupportStyle } from '../slicer/resin-supports';
import { isResinSupportStyle } from '../slicer/resin-supports';

function Field({
  label,
  unit,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 flex items-baseline justify-between text-xs tracking-wide text-[var(--ns-muted)]">
        <span className="uppercase">{label}</span>
        <span>{unit}</span>
      </span>
      <input
        className="w-full min-w-0 rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        data-support-field={label}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(next);
        }}
      />
    </label>
  );
}

export function ResinSupportPanel({
  settings,
  plan,
  pickA,
  pickB,
  busy,
  canGenerate,
  onSettings,
  onGenerate,
  onPickA,
  onPickB,
  onManual,
}: {
  settings: ResinSupportSettings;
  plan: ResinSupportPlan | null;
  pickA: string;
  pickB: string;
  busy: boolean;
  canGenerate: boolean;
  onSettings: (settings: ResinSupportSettings) => void;
  onGenerate: () => void;
  onPickA: (id: string) => void;
  onPickB: (id: string) => void;
  onManual: () => void;
}) {
  const supports = plan?.supports ?? [];
  return (
    <div className="space-y-2" data-resin-supports>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Resin supports</h3>
      <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
        Auto supports follow overhangs and islands. Tip, base, thickness, and spacing are resin millimetres. They do not
        use a nozzle or filament wall rules.
      </p>
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Style</span>
        <select
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Support style"
          data-support-style
          value={settings.style}
          onChange={(event) => {
            const style = event.target.value;
            if (isResinSupportStyle(style)) onSettings({ ...settings, style: style as ResinSupportStyle });
          }}
        >
          <option value="light">Light</option>
          <option value="medium">Medium</option>
          <option value="heavy">Heavy</option>
        </select>
      </label>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <Field
          label="Tip penetration"
          unit="mm"
          min={0.05}
          max={2}
          step={0.05}
          value={settings.tipPenetrationMm}
          onChange={(tipPenetrationMm) => onSettings({ ...settings, tipPenetrationMm })}
        />
        <Field
          label="Base size"
          unit="mm"
          min={0.4}
          max={20}
          step={0.1}
          value={settings.baseSizeMm}
          onChange={(baseSizeMm) => onSettings({ ...settings, baseSizeMm })}
        />
        <Field
          label="Thickness"
          unit="mm"
          min={0.1}
          max={6}
          step={0.1}
          value={settings.thicknessMm}
          onChange={(thicknessMm) => onSettings({ ...settings, thicknessMm })}
        />
        <Field
          label="Spacing"
          unit="mm"
          min={0.4}
          max={20}
          step={0.1}
          value={settings.spacingMm}
          onChange={(spacingMm) => onSettings({ ...settings, spacingMm })}
        />
      </div>
      <label className="flex items-center gap-2 text-sm text-[var(--ns-text)]">
        <input
          type="checkbox"
          aria-label="Bridges between supports"
          data-support-bridges
          checked={settings.bridges}
          onChange={(event) => onSettings({ ...settings, bridges: event.target.checked })}
        />
        Bridges between supports
      </label>
      <button
        type="button"
        data-generate-supports
        className="w-full rounded border border-[var(--ns-msla)] bg-[var(--ns-msla-bg)] px-3 py-2 text-sm font-semibold text-[var(--ns-msla)] disabled:opacity-40"
        disabled={!canGenerate || busy}
        onClick={onGenerate}
      >
        {busy ? 'Generating supports…' : 'Generate supports'}
      </button>
      {supports.length >= 2 ? (
        <div className="space-y-2" data-manual-support>
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
            Draw a support by hand between two existing supports. Click a pillar on the vat, or pick the two supports
            here.
          </p>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">First support</span>
              <select
                className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
                aria-label="First support"
                data-support-pick="a"
                value={pickA}
                onChange={(event) => onPickA(event.target.value)}
              >
                <option value="">Pick</option>
                {supports.map((support) => (
                  <option key={support.id} value={support.id}>
                    {support.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Second support</span>
              <select
                className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
                aria-label="Second support"
                data-support-pick="b"
                value={pickB}
                onChange={(event) => onPickB(event.target.value)}
              >
                <option value="">Pick</option>
                {supports.map((support) => (
                  <option key={support.id} value={support.id}>
                    {support.id}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            type="button"
            data-add-manual-support
            className="w-full rounded border border-[var(--ns-line)] px-3 py-1.5 text-sm text-[var(--ns-text)] enabled:hover:border-[var(--ns-brass)] disabled:opacity-40"
            disabled={!pickA || !pickB || pickA === pickB}
            onClick={onManual}
          >
            Add support between
          </button>
        </div>
      ) : null}
      {plan ? (
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]" data-support-count>
          {plan.supports.length} supports · {plan.bridges.length} bridges
        </p>
      ) : null}
    </div>
  );
}
