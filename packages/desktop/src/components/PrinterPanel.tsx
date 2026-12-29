import type { AntiAliasing, AxisMotion, InfillPattern, Kinematics, LaserMode, PrinterProfile } from '@nodestudio/shared';
import {
  antiAliasingLabel,
  infillPatternLabel,
  infillPatternPresets,
  isCamKinematics,
  printerProfileSchema,
  resinShellFloorMm,
  shrinkageCompensation,
  visiblePrintSettings,
} from '@nodestudio/shared';
import type { PrinterLink } from '../machine-state';
import type { PrinterMonitorState } from '../printer/moonraker';
import type { DiscoveredPrinter } from '../printer/types';
import { featureFloor } from '../geometry/process-rules';
import {
  clampFilamentSupports,
  filamentSupportStyles,
  type FilamentSupportSettings,
  type FilamentSupportStyle,
} from '../slicer/filament-supports';
import {
  activeProfile,
  duplicateActive,
  removeProfile,
  replaceActive,
  selectKinematics,
  selectProfile,
  type ProfileLibrary,
} from '../profiles';
import { PrinterMonitor } from './PrinterMonitor';
import { ResinSupportPanel } from './ResinSupportPanel';
import type { ResinSupportPlan, ResinSupportSettings } from '../slicer/resin-supports';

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
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(next);
        }}
      />
    </label>
  );
}

const motionOptions: Array<{ id: AxisMotion; label: string }> = [
  { id: 'belt', label: 'Belt' },
  { id: 'leadScrew', label: 'Lead screw' },
  { id: 'ballScrew', label: 'Ball screw' },
];

function motionLabel(motion: AxisMotion): string {
  return motionOptions.find((option) => option.id === motion)?.label ?? motion;
}

function styleLabel(style: FilamentSupportStyle): string {
  if (style === 'snug') return 'Snug';
  if (style === 'tree') return 'Tree';
  return 'Grid';
}

function FilamentSupports({
  profile,
  settings,
  onChange,
}: {
  profile: PrinterProfile;
  settings: FilamentSupportSettings;
  onChange: (settings: FilamentSupportSettings) => void;
}) {
  function commit(next: FilamentSupportSettings): void {
    onChange(clampFilamentSupports(next, profile.nozzleDiameterMm));
  }
  return (
    <div className="space-y-2" data-filament-supports>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Filament supports</h3>
      <label className="flex items-center gap-2 text-sm text-[var(--ns-text)]">
        <input
          type="checkbox"
          checked={settings.enabled}
          aria-label="Filament supports"
          data-support-enabled
          onChange={(event) => commit({ ...settings, enabled: event.target.checked })}
        />
        Supports
      </label>
      {settings.enabled ? (
        <>
          <div>
            <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Style</span>
            <div className="flex flex-wrap gap-1" data-support-style>
              {filamentSupportStyles.map((style) => (
                <button
                  key={style}
                  type="button"
                  aria-label={`Support style ${styleLabel(style)}`}
                  aria-pressed={settings.style === style}
                  data-support-style-option={style}
                  className={`rounded border px-2 py-1 text-xs ${
                    settings.style === style
                      ? 'border-[var(--ns-brass)] bg-[var(--ns-accent)] text-[var(--ns-brass)]'
                      : 'border-[var(--ns-line)] text-[var(--ns-text)] hover:border-[var(--ns-brass)]'
                  }`}
                  onClick={() => commit({ ...settings, style })}
                >
                  {styleLabel(style)}
                </button>
              ))}
            </div>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <label className="block min-w-0">
              <span className="mb-1 flex items-baseline justify-between text-xs tracking-wide text-[var(--ns-muted)]">
                <span className="uppercase">Spacing</span>
                <span>mm</span>
              </span>
              <input
                className="w-full min-w-0 rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
                type="number"
                min={Math.max(profile.nozzleDiameterMm, 0.4)}
                max={20}
                step={0.1}
                value={settings.spacingMm}
                aria-label="Support spacing"
                data-support-spacing
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) commit({ ...settings, spacingMm: next });
                }}
              />
            </label>
            <Field
              label="Thickness"
              unit="mm"
              min={profile.nozzleDiameterMm}
              max={profile.nozzleDiameterMm * 3}
              step={0.05}
              value={settings.thicknessMm}
              onChange={(thicknessMm) => commit({ ...settings, thicknessMm })}
            />
          </div>
          <Field
            label="Overhang"
            unit="°"
            min={0}
            max={90}
            step={1}
            value={settings.overhangDeg}
            onChange={(overhangDeg) => commit({ ...settings, overhangDeg })}
          />
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
            Thickness follows the {profile.nozzleDiameterMm} mm nozzle. Overhang is degrees from vertical, the same
            angle the overhang view uses. These supports are filament beads, not resin tips.
          </p>
        </>
      ) : (
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
          Turn supports on for overhangs. Spacing, style, thickness, and the overhang angle appear after that.
        </p>
      )}
    </div>
  );
}

function ResinHollowFields({
  profile,
  commit,
}: {
  profile: PrinterProfile;
  commit: (next: PrinterProfile) => void;
}) {
  const floor = resinShellFloorMm(profile, profile.minLayerHeightMm);
  return (
    <div className="space-y-2" data-resin-hollow>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Hollow</h3>
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Hollow</span>
        <select
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Hollow"
          value={profile.resinHollowEnabled ? 'on' : 'off'}
          onChange={(event) => commit({ ...profile, resinHollowEnabled: event.target.value === 'on' })}
        >
          <option value="off">Off</option>
          <option value="on">On</option>
        </select>
      </label>
      {profile.resinHollowEnabled ? (
        <>
          <Field
            label="Shell thickness"
            unit="mm"
            min={floor.minShellMm}
            max={20}
            step={0.1}
            value={profile.resinShellThicknessMm}
            onChange={(resinShellThicknessMm) => commit({ ...profile, resinShellThicknessMm })}
          />
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <Field
              label="Drain holes"
              unit="holes"
              min={0}
              max={16}
              step={1}
              value={profile.resinDrainHoleCount}
              onChange={(resinDrainHoleCount) => commit({ ...profile, resinDrainHoleCount })}
            />
            <Field
              label="Hole diameter"
              unit="mm"
              min={0.1}
              max={20}
              step={0.1}
              value={profile.resinDrainHoleDiameterMm}
              onChange={(resinDrainHoleDiameterMm) => commit({ ...profile, resinDrainHoleDiameterMm })}
            />
          </div>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Lattice</span>
            <select
              className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
              aria-label="Lattice"
              value={profile.resinLatticeEnabled ? 'on' : 'off'}
              onChange={(event) => commit({ ...profile, resinLatticeEnabled: event.target.value === 'on' })}
            >
              <option value="off">Off</option>
              <option value="on">On</option>
            </select>
          </label>
          {profile.resinLatticeEnabled ? (
            <Field
              label="Lattice spacing"
              unit="mm"
              min={0.5}
              max={50}
              step={0.5}
              value={profile.resinLatticeSpacingMm}
              onChange={(resinLatticeSpacingMm) => commit({ ...profile, resinLatticeSpacingMm })}
            />
          ) : null}
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
            Shell thickness uses the {profile.xyResolutionMicrons} µm XY pixel and the {profile.minLayerHeightMm} mm
            layer, not a nozzle. Drain holes open the bottom wall. The lattice is a resin strut grid inside the cavity.
          </p>
        </>
      ) : (
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
          Off slices the model solid. On leaves a resin shell. Drain holes and a lattice stay available after hollow is
          on.
        </p>
      )}
    </div>
  );
}

function InfillFields({
  profile,
  commit,
}: {
  profile: PrinterProfile;
  commit: (next: PrinterProfile) => void;
}) {
  return (
    <div className="space-y-2" data-infill-settings>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Infill</h3>
      <Field
        label="Infill density"
        unit="%"
        min={0}
        max={100}
        step={1}
        value={profile.infillDensityPercent}
        onChange={(infillDensityPercent) => commit({ ...profile, infillDensityPercent })}
      />
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Infill pattern</span>
        <select
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Infill pattern"
          value={profile.infillPattern}
          onChange={(event) => {
            const infillPattern = event.target.value as InfillPattern;
            commit({ ...profile, infillPattern });
          }}
        >
          {infillPatternPresets.map((pattern) => (
            <option key={pattern} value={pattern}>
              {infillPatternLabel(pattern)}
            </option>
          ))}
          <option value="custom">Custom</option>
        </select>
      </label>
      {profile.infillPattern === 'custom' ? (
        <label className="block">
          <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Custom pattern</span>
          <input
            className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
            aria-label="Custom infill pattern"
            value={profile.infillCustomPattern}
            maxLength={40}
            onChange={(event) => commit({ ...profile, infillCustomPattern: event.target.value })}
          />
        </label>
      ) : null}
      <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
        Density and pattern stay on this filament printer. Slice draws the infill in the layer preview.
      </p>
    </div>
  );
}

function axisSummary(profile: PrinterProfile): string {
  return (['x', 'y', 'z'] as const)
    .map((axis) => {
      const drive = profile.axes[axis];
      const pitch = drive.motion === 'belt' || drive.pitchMm === undefined ? '' : ` ${drive.pitchMm} mm`;
      return `${axis.toUpperCase()} ${motionLabel(drive.motion).toLowerCase()}${pitch}`;
    })
    .join(' · ');
}

export function PrinterPanel({
  library,
  onLibrary,
  error,
  onInvalid,
  canSlice,
  slicing,
  sliceNote,
  onSlice,
  link,
  onLink,
  monitor,
  watching,
  onConnect,
  onDisconnect,
  canSend,
  sending,
  cameraSnapshot,
  discovered,
  onDiscover,
  onSend,
  onPause,
  onResume,
  simple = false,
  customMachine = false,
  filamentSupports,
  onFilamentSupports,
  resinSupports,
}: {
  library: ProfileLibrary;
  onLibrary: (library: ProfileLibrary) => void;
  error: string | null;
  onInvalid: (message: string) => void;
  canSlice: boolean;
  slicing: boolean;
  sliceNote: string | null;
  onSlice: () => void;
  link: PrinterLink;
  onLink: (link: PrinterLink) => void;
  monitor: PrinterMonitorState;
  watching: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  canSend: boolean;
  sending: boolean;
  cameraSnapshot: string | null;
  discovered: DiscoveredPrinter[];
  onDiscover: () => void;
  onSend: () => void;
  onPause: () => void;
  onResume: () => void;
  simple?: boolean;
  customMachine?: boolean;
  filamentSupports: FilamentSupportSettings;
  onFilamentSupports: (settings: FilamentSupportSettings) => void;
  resinSupports?: {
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
  };
}) {
  const profile = activeProfile(library);
  const floor = featureFloor(profile);
  const resin = profile.kinematics === 'MSLA';
  const mill = profile.kinematics === 'CNC';
  const laser = profile.kinematics === 'LASER';
  const shop = isCamKinematics(profile.kinematics);
  const shown = visiblePrintSettings(profile.kinematics);

  function commit(next: PrinterProfile): void {
    const parsed = printerProfileSchema.safeParse(next);
    if (!parsed.success) {
      onInvalid(parsed.error.issues[0]?.message ?? 'Profile is invalid.');
      return;
    }
    onInvalid('');
    onLibrary(replaceActive(library, parsed.data));
  }

  function setDrive(axis: 'x' | 'y' | 'z', motion: AxisMotion): void {
    const current = profile.axes[axis];
    const drive = motion === 'belt' ? { motion } : { motion, pitchMm: current.pitchMm ?? 8 };
    commit({ ...profile, axes: { ...profile.axes, [axis]: drive } });
  }

  const sliceButton = (
    <button
      type="button"
      data-slice
      className="rounded border border-[var(--ns-brass)] bg-[var(--ns-accent)] px-3 py-2 text-sm font-semibold text-[var(--ns-brass)] disabled:opacity-40"
      disabled={!canSlice || slicing}
      onClick={onSlice}
    >
      {slicing ? (shop ? 'Planning…' : 'Slicing…') : shop ? 'Generate path' : 'Slice'}
    </button>
  );

  if (simple) {
    return (
      <aside
        className="flex w-80 shrink-0 flex-col gap-4 overflow-x-hidden overflow-y-auto border-r border-[var(--ns-line)] bg-[var(--ns-panel)] px-4 py-4"
        data-job-panel={profile.kinematics}
      >
        <div>
          <h2 className="text-sm font-semibold tracking-wide">{shop ? 'Machine' : 'Printer'}</h2>
          <p className="mt-1 text-xs text-[var(--ns-muted)]" data-profile-id={profile.id}>
            {profile.name}
          </p>
        </div>
        {sliceButton}
        {resin && resinSupports ? <ResinSupportPanel {...resinSupports} /> : null}
        {sliceNote ? (
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]" data-slicer-hint>
            {sliceNote}
          </p>
        ) : (
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
            {resin
              ? 'Generate supports for overhangs and islands, then slice and export the resin file.'
              : mill
                ? 'Generate a path, then export G-code and run that file in your mill sender.'
                : laser
                  ? 'Generate a path, then export G-code and run that file on the laser.'
                  : 'Slice the model, then export G-code or send the print.'}
          </p>
        )}
        {profile.kinematics === 'FDM' ? (
          <FilamentSupports profile={profile} settings={filamentSupports} onChange={onFilamentSupports} />
        ) : null}
        {customMachine ? (
          <div className="grid min-w-0 grid-cols-3 gap-2">
            <Field
              label="X"
              unit="mm"
              min={1}
              max={5000}
              step={1}
              value={profile.buildVolumeMm.x}
              onChange={(x) => commit({ ...profile, buildVolumeMm: { ...profile.buildVolumeMm, x } })}
            />
            <Field
              label="Y"
              unit="mm"
              min={1}
              max={5000}
              step={1}
              value={profile.buildVolumeMm.y}
              onChange={(y) => commit({ ...profile, buildVolumeMm: { ...profile.buildVolumeMm, y } })}
            />
            <Field
              label="Z"
              unit="mm"
              min={1}
              max={5000}
              step={1}
              value={profile.buildVolumeMm.z}
              onChange={(z) => commit({ ...profile, buildVolumeMm: { ...profile.buildVolumeMm, z } })}
            />
          </div>
        ) : null}
        {customMachine ? (
          <div className="space-y-2" data-axis-drives>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Axis drives</h3>
            <p className="text-xs leading-relaxed text-[var(--ns-muted)]">{axisSummary(profile)}</p>
            {(['x', 'y', 'z'] as const).map((axis) => {
              const drive = profile.axes[axis];
              return (
                <div key={axis} className="grid min-w-0 grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">{axis} motion</span>
                    <select
                      className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
                      aria-label={`${axis.toUpperCase()} motion`}
                      value={drive.motion}
                      onChange={(event) => setDrive(axis, event.target.value as AxisMotion)}
                    >
                      {motionOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {drive.motion === 'belt' ? (
                    <p className="self-end pb-2 text-xs text-[var(--ns-muted)]">Belt, no pitch</p>
                  ) : (
                    <Field
                      label={`${axis.toUpperCase()} pitch`}
                      unit="mm/rev"
                      min={0.5}
                      max={100}
                      step={0.5}
                      value={drive.pitchMm ?? 8}
                      onChange={(pitchMm) =>
                        commit({ ...profile, axes: { ...profile.axes, [axis]: { motion: drive.motion, pitchMm } } })
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
        {resin ? (
          <Field
            label="XY resolution"
            unit="µm"
            min={1}
            max={2000}
            step={1}
            value={profile.xyResolutionMicrons}
            onChange={(xyResolutionMicrons) => commit({ ...profile, xyResolutionMicrons })}
          />
        ) : shop ? null : (
          <Field
            label="Nozzle diameter"
            unit="mm"
            min={0.05}
            max={3}
            step={0.05}
            value={profile.nozzleDiameterMm}
            onChange={(nozzleDiameterMm) => commit({ ...profile, nozzleDiameterMm })}
          />
        )}
        {resin ? <ResinHollowFields profile={profile} commit={commit} /> : null}
        {profile.kinematics === 'FDM' ? <InfillFields profile={profile} commit={commit} /> : null}
        {mill ? (
          <div className="space-y-2" data-mill-settings>
            <Field
              label="Tool diameter"
              unit="mm"
              min={0.1}
              max={50}
              step={0.025}
              value={profile.toolDiameterMm}
              onChange={(toolDiameterMm) => commit({ ...profile, toolDiameterMm })}
            />
            <Field
              label="Cut depth"
              unit="mm"
              min={0.1}
              max={200}
              step={0.1}
              value={profile.millDepthMm}
              onChange={(millDepthMm) => commit({ ...profile, millDepthMm })}
            />
          </div>
        ) : null}
        {laser ? (
          <div className="space-y-2" data-laser-settings>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Mode</span>
              <select
                className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
                aria-label="Laser mode"
                value={profile.laserMode}
                onChange={(event) => {
                  const laserMode = event.target.value as LaserMode;
                  if (laserMode === 'engrave' || laserMode === 'cut') commit({ ...profile, laserMode });
                }}
              >
                <option value="engrave">Engrave</option>
                <option value="cut">Cut</option>
              </select>
            </label>
            <div className="grid min-w-0 grid-cols-2 gap-2">
              <Field
                label="Power"
                unit=""
                min={0}
                max={1000}
                step={10}
                value={profile.laserPowerS}
                onChange={(laserPowerS) => commit({ ...profile, laserPowerS })}
              />
              <Field
                label="Speed"
                unit="mm/min"
                min={10}
                max={20000}
                step={10}
                value={profile.laserSpeedMmMin}
                onChange={(laserSpeedMmMin) => commit({ ...profile, laserSpeedMmMin })}
              />
            </div>
          </div>
        ) : null}
        {error ? <p className="text-xs text-[var(--ns-error)]">{error}</p> : null}
        {shop ? (
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]" data-shop-export>
            Export the G-code file and run it on the {mill ? 'mill' : 'laser'}.
          </p>
        ) : (
          <PrinterMonitor
            link={link}
            monitor={monitor}
            watching={watching}
            onLink={onLink}
            onConnect={onConnect}
            onDisconnect={onDisconnect}
            resin={resin}
            canSend={canSend}
            sending={sending}
            cameraSnapshot={cameraSnapshot}
            discovered={discovered}
            onDiscover={onDiscover}
            onSend={onSend}
            onPause={onPause}
            onResume={onResume}
            simple
          />
        )}
      </aside>
    );
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-x-hidden overflow-y-auto border-r border-[var(--ns-line)] bg-[var(--ns-panel)] px-4 py-4">
      <div>
        <h2 className="text-sm font-semibold tracking-wide">{shop ? 'Machine' : 'Printer'}</h2>
        <p className="mt-1 text-xs text-[var(--ns-muted)]" data-profile-id={profile.id}>
          {profile.name}
        </p>
      </div>
      {sliceButton}
      {resin && resinSupports ? <ResinSupportPanel {...resinSupports} /> : null}
      {sliceNote ? (
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]" data-slicer-hint>
          {sliceNote}
        </p>
      ) : null}
      {profile.kinematics === 'FDM' ? (
        <FilamentSupports profile={profile} settings={filamentSupports} onChange={onFilamentSupports} />
      ) : null}
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Saved profiles</span>
        <select
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Machine profile"
          value={profile.id}
          onChange={(event) => onLibrary(selectProfile(library, event.target.value))}
        >
          {library.profiles.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.kinematics}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Name</span>
        <input
          className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          aria-label="Profile name"
          value={profile.name}
          onChange={(event) => {
            const name = event.target.value;
            if (name.trim().length === 0) return;
            commit({ ...profile, name });
          }}
        />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
          onClick={() => onLibrary(duplicateActive(library, `profile-${crypto.randomUUID()}`))}
        >
          Save as new
        </button>
        <button
          type="button"
          className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] disabled:opacity-40"
          disabled={library.profiles.length < 2}
          onClick={() => onLibrary(removeProfile(library, profile.id))}
        >
          Delete
        </button>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded border border-[var(--ns-line)] p-1" role="group" aria-label="Kinematics">
        {(['FDM', 'MSLA', 'CNC', 'LASER'] as const).map((kinematics) => {
          const active = profile.kinematics === kinematics;
          const tone =
            kinematics === 'MSLA'
              ? 'bg-[var(--ns-msla-bg)] text-[var(--ns-msla)]'
              : kinematics === 'CNC'
                ? 'bg-[var(--ns-cnc-bg)] text-[var(--ns-cnc)]'
                : kinematics === 'LASER'
                  ? 'bg-[var(--ns-laser-bg)] text-[var(--ns-laser)]'
                  : 'bg-[var(--ns-accent)] text-[var(--ns-fdm)]';
          return (
            <button
              key={kinematics}
              type="button"
              aria-pressed={active}
              className={`rounded px-2 py-1.5 text-sm ${active ? tone : 'text-[var(--ns-muted)]'}`}
              onClick={() => onLibrary(selectKinematics(library, kinematics))}
            >
              {kinematics}
            </button>
          );
        })}
      </div>
      <div className="grid min-w-0 grid-cols-3 gap-2">
        <Field
          label="X"
          unit="mm"
          min={1}
          max={5000}
          step={1}
          value={profile.buildVolumeMm.x}
          onChange={(x) => commit({ ...profile, buildVolumeMm: { ...profile.buildVolumeMm, x } })}
        />
        <Field
          label="Y"
          unit="mm"
          min={1}
          max={5000}
          step={1}
          value={profile.buildVolumeMm.y}
          onChange={(y) => commit({ ...profile, buildVolumeMm: { ...profile.buildVolumeMm, y } })}
        />
        <Field
          label="Z"
          unit="mm"
          min={1}
          max={5000}
          step={1}
          value={profile.buildVolumeMm.z}
          onChange={(z) => commit({ ...profile, buildVolumeMm: { ...profile.buildVolumeMm, z } })}
        />
      </div>
      <div className="space-y-2" data-axis-drives>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Axis drives</h3>
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]">{axisSummary(profile)}</p>
        {(['x', 'y', 'z'] as const).map((axis) => {
          const drive = profile.axes[axis];
          return (
            <div key={axis} className="grid min-w-0 grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">{axis} motion</span>
                <select
                  className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
                  aria-label={`${axis.toUpperCase()} motion`}
                  value={drive.motion}
                  onChange={(event) => setDrive(axis, event.target.value as AxisMotion)}
                >
                  {motionOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {drive.motion === 'belt' ? (
                <p className="self-end pb-2 text-xs text-[var(--ns-muted)]">Belt, no pitch</p>
              ) : (
                <Field
                  label={`${axis.toUpperCase()} pitch`}
                  unit="mm/rev"
                  min={0.5}
                  max={100}
                  step={0.5}
                  value={drive.pitchMm ?? 8}
                  onChange={(pitchMm) => commit({ ...profile, axes: { ...profile.axes, [axis]: { motion: drive.motion, pitchMm } } })}
                />
              )}
            </div>
          );
        })}
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
          A linear bearing guides the carriage. Pitch is the lead screw or ball screw, in millimetres per revolution.
        </p>
      </div>
      {resin ? (
        <Field
          label="XY resolution"
          unit="µm"
          min={1}
          max={2000}
          step={1}
          value={profile.xyResolutionMicrons}
          onChange={(xyResolutionMicrons) => commit({ ...profile, xyResolutionMicrons })}
        />
      ) : shop ? null : (
        <Field
          label="Nozzle diameter"
          unit="mm"
          min={0.05}
          max={3}
          step={0.05}
          value={profile.nozzleDiameterMm}
          onChange={(nozzleDiameterMm) => commit({ ...profile, nozzleDiameterMm })}
        />
      )}
      {profile.kinematics === 'FDM' ? <InfillFields profile={profile} commit={commit} /> : null}
      {mill ? (
        <div className="space-y-2" data-mill-settings>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Mill</h3>
          <Field
            label="Tool diameter"
            unit="mm"
            min={0.1}
            max={50}
            step={0.025}
            value={profile.toolDiameterMm}
            onChange={(toolDiameterMm) => commit({ ...profile, toolDiameterMm })}
          />
          <Field
            label="Stepdown"
            unit="mm"
            min={0.05}
            max={20}
            step={0.05}
            value={profile.stepdownMm}
            onChange={(stepdownMm) => commit({ ...profile, stepdownMm })}
          />
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <Field
              label="Feed"
              unit="mm/min"
              min={10}
              max={20000}
              step={10}
              value={profile.millFeedMmMin}
              onChange={(millFeedMmMin) => commit({ ...profile, millFeedMmMin })}
            />
            <Field
              label="Plunge"
              unit="mm/min"
              min={10}
              max={5000}
              step={10}
              value={profile.millPlungeMmMin}
              onChange={(millPlungeMmMin) => commit({ ...profile, millPlungeMmMin })}
            />
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <Field
              label="Safe Z"
              unit="mm"
              min={0.5}
              max={50}
              step={0.5}
              value={profile.millSafeZMm}
              onChange={(millSafeZMm) => commit({ ...profile, millSafeZMm })}
            />
            <Field
              label="Cut depth"
              unit="mm"
              min={0.1}
              max={200}
              step={0.1}
              value={profile.millDepthMm}
              onChange={(millDepthMm) => commit({ ...profile, millDepthMm })}
            />
          </div>
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
            Work area is the X, Y, and Z fields above, in millimetres. The path is a 2.5D pocket and contour. Nozzle and resin settings stay off this mill.
          </p>
        </div>
      ) : null}
      {laser ? (
        <div className="space-y-2" data-laser-settings>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Laser</h3>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Mode</span>
            <select
              className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
              aria-label="Laser mode"
              value={profile.laserMode}
              onChange={(event) => {
                const laserMode = event.target.value as LaserMode;
                if (laserMode === 'engrave' || laserMode === 'cut') commit({ ...profile, laserMode });
              }}
            >
              <option value="engrave">Engrave</option>
              <option value="cut">Cut</option>
            </select>
          </label>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <Field
              label="Power"
              unit="S"
              min={0}
              max={1000}
              step={10}
              value={profile.laserPowerS}
              onChange={(laserPowerS) => commit({ ...profile, laserPowerS })}
            />
            <Field
              label="Speed"
              unit="mm/min"
              min={10}
              max={20000}
              step={10}
              value={profile.laserSpeedMmMin}
              onChange={(laserSpeedMmMin) => commit({ ...profile, laserSpeedMmMin })}
            />
          </div>
          <Field
            label="Passes"
            unit="passes"
            min={1}
            max={20}
            step={1}
            value={profile.laserPasses}
            onChange={(laserPasses) => commit({ ...profile, laserPasses })}
          />
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
            Engrave uses M4 and the silhouette. Cut uses M3 and the outline. Power is the GRBL S value. Nozzle and resin settings stay off this laser.
          </p>
        </div>
      ) : null}
      {shop ? null : (
      <div className="space-y-2" data-print-settings={profile.kinematics}>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ns-muted)]">Print</h3>
        {shown.speed ? (
          <Field
            label="Print speed"
            unit="mm/s"
            min={1}
            max={500}
            step={5}
            value={profile.printSpeedMmS}
            onChange={(printSpeedMmS) => commit({ ...profile, printSpeedMmS })}
          />
        ) : null}
        {shown.hotend ? (
          <Field
            label="Hotend"
            unit="°C"
            min={0}
            max={450}
            step={5}
            value={profile.hotendTempC}
            onChange={(hotendTempC) => commit({ ...profile, hotendTempC })}
          />
        ) : null}
        {shown.bed ? (
          <Field
            label="Bed heat"
            unit="°C"
            min={0}
            max={150}
            step={5}
            value={profile.bedTempC}
            onChange={(bedTempC) => commit({ ...profile, bedTempC })}
          />
        ) : null}
        {shown.burnIn ? (
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <Field
              label="Burn-in layers"
              unit="layers"
              min={0}
              max={200}
              step={1}
              value={profile.burnInLayerCount}
              onChange={(burnInLayerCount) => commit({ ...profile, burnInLayerCount })}
            />
            <Field
              label="Burn-in exposure"
              unit="s"
              min={0.1}
              max={120}
              step={0.1}
              value={profile.burnInExposureTimeS}
              onChange={(burnInExposureTimeS) => commit({ ...profile, burnInExposureTimeS })}
            />
          </div>
        ) : null}
        {shown.transition ? (
          <Field
            label="Transition layers"
            unit="layers"
            min={0}
            max={200}
            step={1}
            value={profile.transitionLayerCount}
            onChange={(transitionLayerCount) => commit({ ...profile, transitionLayerCount })}
          />
        ) : null}
        {shown.exposure ? (
          <Field
            label="Normal exposure"
            unit="s"
            min={0.1}
            max={120}
            step={0.1}
            value={profile.exposureTimeS}
            onChange={(exposureTimeS) => commit({ ...profile, exposureTimeS })}
          />
        ) : null}
        {shown.lift ? (
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <Field
              label="Lift height"
              unit="mm"
              min={0}
              max={50}
              step={0.5}
              value={profile.liftHeightMm}
              onChange={(liftHeightMm) => commit({ ...profile, liftHeightMm })}
            />
            <Field
              label="Lift speed"
              unit="mm/s"
              min={0.1}
              max={50}
              step={0.1}
              value={profile.liftSpeedMmS}
              onChange={(liftSpeedMmS) => commit({ ...profile, liftSpeedMmS })}
            />
          </div>
        ) : null}
        {shown.antiAliasing ? (
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-wide text-[var(--ns-muted)]">Anti-aliasing</span>
            <select
              className="w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
              aria-label="Anti-aliasing"
              value={profile.antiAliasing}
              onChange={(event) => {
                const antiAliasing = event.target.value as AntiAliasing;
                if (antiAliasing === 'off' || antiAliasing === 'smooth' || antiAliasing === 'sharpen' || antiAliasing === 'contrast') {
                  commit({ ...profile, antiAliasing });
                }
              }}
            >
              {(['off', 'smooth', 'sharpen', 'contrast'] as const).map((mode) => (
                <option key={mode} value={mode}>
                  {antiAliasingLabel(mode)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {resin ? <ResinHollowFields profile={profile} commit={commit} /> : null}
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
          {resin
            ? 'Burn-in layers stay at the burn-in exposure. Transition layers fade to the normal exposure. Lift height and lift speed are added to the time estimate.'
            : 'Speed, heat, and infill are saved with this printer. Resin exposure stays on the MSLA profile.'}
        </p>
      </div>
      )}
      <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
        {resin
          ? `Resin has no nozzle. In-plane features follow the ${profile.xyResolutionMicrons} µm pixel pitch (${floor.minXyMm} mm). Layers ${profile.minLayerHeightMm}–${profile.maxLayerHeightMm} mm. Material ${profile.materialType}.`
          : mill
            ? `Mill floor is ${floor.minXyMm} mm, the ${profile.toolDiameterMm} mm tool. Work area ${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm. Material ${profile.materialType}.`
            : laser
              ? `Laser floor is ${floor.minXyMm} mm. Work area ${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm. Material ${profile.materialType}.`
              : `Wall floor is ${floor.minXyMm} mm (2 × ${profile.nozzleDiameterMm} mm nozzle). Layers ${profile.minLayerHeightMm}–${profile.maxLayerHeightMm} mm. Material ${profile.materialType}.`}
      </p>
      {shop ? null : (
        <>
      <Field
        label="Material shrinkage"
        unit="%"
        min={0}
        max={20}
        step={0.1}
        value={profile.materialShrinkagePercent}
        onChange={(materialShrinkagePercent) => commit({ ...profile, materialShrinkagePercent })}
      />
      <p className="text-xs leading-relaxed text-[var(--ns-muted)]" data-shrinkage>
        {profile.materialShrinkagePercent > 0
          ? `Slice and export grow the mesh by ${shrinkageCompensation(profile.materialShrinkagePercent).toFixed(3)}× so the printed size matches the design. Clearance stays ${profile.clearanceToleranceMm} mm.`
          : `No shrinkage compensation. Slice and export keep the design size. Clearance stays ${profile.clearanceToleranceMm} mm.`}
      </p>
        </>
      )}
      {sliceNote ? null : (
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
          {resin
            ? 'Generate resin supports, then slice the mesh into resin images. Export SL1 writes a Prusa SL1 file. The FDM slicer is not called. PrusaLink can receive that archive. ChiTu SDCP does not.'
            : mill
              ? 'Generate a 2.5D mill path from the model on the bed. Export G-code writes a GRBL file on this computer. NodeStudio does not send mill jobs over the network.'
              : laser
                ? 'Generate an engrave or cut path from the model on the bed. Export G-code writes a GRBL laser file on this computer. NodeStudio does not send laser jobs over the network.'
                : 'Slice the compiled mesh. OrcaSlicer or PrusaSlicer runs when it is on PATH. Otherwise the bed shows a local slice plan.'}
        </p>
      )}
      {error ? <p className="text-xs text-[var(--ns-error)]">{error}</p> : null}
      {shop ? (
        <p className="text-xs leading-relaxed text-[var(--ns-muted)]" data-shop-export>
          Export the G-code file and run it on the {mill ? 'mill' : 'laser'}. A LAN send is not added: GRBL machines here are not a clear local printer protocol.
        </p>
      ) : (
      <PrinterMonitor
        link={link}
        monitor={monitor}
        watching={watching}
        onLink={onLink}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
        resin={resin}
        canSend={canSend}
        sending={sending}
        cameraSnapshot={cameraSnapshot}
        discovered={discovered}
        onDiscover={onDiscover}
        onSend={onSend}
        onPause={onPause}
        onResume={onResume}
      />
      )}
    </aside>
  );
}
