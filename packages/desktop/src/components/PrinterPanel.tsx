import type { Kinematics, PrinterProfile } from '@nodestudio/shared';
import { printerProfileSchema } from '@nodestudio/shared';
import { featureFloor } from '../geometry/process-rules';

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
    <label className="block">
      <span className="mb-1 flex items-baseline justify-between text-xs tracking-wide text-[#b3a89a]">
        <span className="uppercase">{label}</span>
        <span>{unit}</span>
      </span>
      <input
        className="w-full rounded border border-[#3a342c] bg-[#14120f] px-2 py-1.5 text-[#f4efe6] outline-none focus:border-[#c4a36a]"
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

export function PrinterPanel({
  profile,
  error,
  onChange,
  onInvalid,
  onKinematics,
}: {
  profile: PrinterProfile;
  error: string | null;
  onChange: (profile: PrinterProfile) => void;
  onInvalid: (message: string) => void;
  onKinematics: (kinematics: Kinematics) => void;
}) {
  const floor = featureFloor(profile);
  const resin = profile.kinematics === 'MSLA';

  function commit(next: PrinterProfile): void {
    const parsed = printerProfileSchema.safeParse(next);
    if (!parsed.success) {
      onInvalid(parsed.error.issues[0]?.message ?? 'Profile is invalid.');
      return;
    }
    onChange(parsed.data);
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-r border-[#3a342c] bg-[#1c1915] px-4 py-4">
      <div>
        <h2 className="text-sm font-semibold tracking-wide">Printer</h2>
        <p className="mt-1 text-xs text-[#b3a89a]">{profile.name}</p>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded border border-[#3a342c] p-1" role="group" aria-label="Kinematics">
        {(['FDM', 'MSLA'] as const).map((kinematics) => {
          const active = profile.kinematics === kinematics;
          return (
            <button
              key={kinematics}
              type="button"
              aria-pressed={active}
              className={`rounded px-2 py-1.5 text-sm ${active ? (kinematics === 'MSLA' ? 'bg-[#1a333c] text-[#7ad7e2]' : 'bg-[#3a2c18] text-[#e39b3a]') : 'text-[#b3a89a]'}`}
              onClick={() => onKinematics(kinematics)}
            >
              {kinematics}
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-3 gap-2">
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
      ) : (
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
      <p className="text-xs leading-relaxed text-[#b3a89a]">
        {resin
          ? `Resin has no nozzle. In-plane features follow the ${profile.xyResolutionMicrons} µm pixel pitch (${floor.minXyMm} mm). Layers ${profile.minLayerHeightMm}–${profile.maxLayerHeightMm} mm. Material ${profile.materialType}.`
          : `Wall floor is ${floor.minXyMm} mm (2 × ${profile.nozzleDiameterMm} mm nozzle). Layers ${profile.minLayerHeightMm}–${profile.maxLayerHeightMm} mm. Material ${profile.materialType}.`}
      </p>
      {error ? <p className="text-xs text-[#e07a5f]">{error}</p> : null}
    </aside>
  );
}
