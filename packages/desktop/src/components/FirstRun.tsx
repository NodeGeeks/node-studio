import { useState } from 'react';
import { brandForJob, brandsForJob, customBrandId, customMachineId } from '../catalog';
import { customChoicesForJob, type MakerJob } from '../job';
import type { ThemeChoice } from '../theme';
import { ThemeControl } from './ThemeControl';

type Step = 'job' | 'print' | 'brand' | 'model';

export function FirstRun({
  onComplete,
  onCancel,
  onAbout,
  theme,
  onTheme,
}: {
  onComplete: (choice: { job: MakerJob; machineId: string; customMachine: boolean }) => void;
  onCancel?: () => void;
  onAbout: () => void;
  theme: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
}) {
  const [step, setStep] = useState<Step>('job');
  const [job, setJob] = useState<MakerJob | null>(null);
  const [brandId, setBrandId] = useState<string | null>(null);

  function pickJob(next: MakerJob): void {
    setJob(next);
    setBrandId(null);
    setStep('brand');
  }

  const brand = job && brandId && brandId !== customBrandId ? brandForJob(job, brandId) : undefined;
  const customChoices = job ? customChoicesForJob(job) : [];

  return (
    <div className="flex h-full min-h-0 items-start justify-center overflow-y-auto bg-[var(--ns-bg)] px-6 py-10" data-first-run={step}>
      <div className="w-full max-w-4xl">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold tracking-wide text-[var(--ns-brass)]">NodeStudio</p>
          <div className="flex items-center gap-3">
            <ThemeControl choice={theme} onChoice={onTheme} />
            <button
              type="button"
              data-about-open
              className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
              onClick={onAbout}
            >
              About
            </button>
          </div>
        </div>
        {step === 'job' ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-wide">Which job?</h1>
            <p className="mt-2 text-sm text-[var(--ns-muted)]">Pick the machine you want to use. You can change this later.</p>
            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              <ChoiceButton title="Print" detail="Filament or resin" onClick={() => setStep('print')} />
              <ChoiceButton title="Mill" detail="Cut a part on a mill" onClick={() => pickJob('mill')} />
              <ChoiceButton title="Laser" detail="Engrave or cut" onClick={() => pickJob('laser')} />
            </div>
            {onCancel ? (
              <button type="button" className="mt-6 text-sm text-[var(--ns-brass)]" onClick={onCancel}>
                Keep current job
              </button>
            ) : null}
          </>
        ) : null}
        {step === 'print' ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-wide">Filament or resin?</h1>
            <p className="mt-2 text-sm text-[var(--ns-muted)]">Filament uses a nozzle. Resin uses a vat and has no nozzle.</p>
            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              <ChoiceButton title="Filament" detail="Slice, then export G-code" onClick={() => pickJob('filament')} />
              <ChoiceButton title="Resin" detail="Slice, then export SL1" onClick={() => pickJob('resin')} />
            </div>
            <button type="button" className="mt-6 text-sm text-[var(--ns-brass)]" onClick={() => setStep('job')}>
              Back
            </button>
          </>
        ) : null}
        {step === 'brand' && job ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-wide">Which brand?</h1>
            <p className="mt-2 text-sm text-[var(--ns-muted)]">
              {job === 'filament'
                ? 'Pick the filament printer brand. Custom machines stay available.'
                : job === 'resin'
                  ? 'Pick the resin printer brand. Resin has no nozzle. Custom stays available.'
                  : job === 'mill'
                    ? 'Pick the mill brand. Custom stays available.'
                    : 'Pick the laser brand. Custom stays available.'}
            </p>
            <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {brandsForJob(job).map((item) => (
                <ChoiceButton
                  key={item.id}
                  title={item.name}
                  detail={item.detail}
                  brandId={item.id}
                  onClick={() => {
                    setBrandId(item.id);
                    setStep('model');
                  }}
                />
              ))}
              <ChoiceButton
                title="Custom"
                detail={
                  job === 'filament'
                    ? 'Tall gantry, or a machine you set yourself'
                    : 'Set this machine yourself'
                }
                brandId={customBrandId}
                onClick={() => {
                  setBrandId(customBrandId);
                  setStep('model');
                }}
              />
            </div>
            <button
              type="button"
              className="mt-6 text-sm text-[var(--ns-brass)]"
              onClick={() => setStep(job === 'filament' || job === 'resin' ? 'print' : 'job')}
            >
              Back
            </button>
          </>
        ) : null}
        {step === 'model' && job && brandId === customBrandId ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-wide">Custom machine</h1>
            <p className="mt-2 text-sm text-[var(--ns-muted)]">
              {job === 'filament'
                ? 'Tall gantry is 600 × 600 × 1500 mm with a Z ball screw. Custom sets each axis.'
                : 'Set the work area, then belt, lead screw, or ball screw on each axis.'}
            </p>
            <div className="mt-8 grid gap-3">
              {customChoices.map((machine) => (
                <ChoiceButton
                  key={machine.id}
                  title={machine.name}
                  detail={machine.detail}
                  modelId={machine.id}
                  onClick={() =>
                    onComplete({
                      job,
                      machineId: machine.id,
                      customMachine: machine.id === customMachineId,
                    })
                  }
                />
              ))}
            </div>
            <button type="button" className="mt-6 text-sm text-[var(--ns-brass)]" onClick={() => setStep('brand')}>
              Back
            </button>
          </>
        ) : null}
        {step === 'model' && job && brand ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-wide">Which {brand.name} model?</h1>
            <p className="mt-2 text-sm text-[var(--ns-muted)]">
              The model loads its published build volume and the settings that machine uses.
            </p>
            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              {brand.models.map((item) => (
                <ChoiceButton
                  key={item.id}
                  title={item.name}
                  detail={item.detail}
                  modelId={item.id}
                  onClick={() =>
                    onComplete({
                      job,
                      machineId: item.id,
                      customMachine: false,
                    })
                  }
                />
              ))}
            </div>
            <button type="button" className="mt-6 text-sm text-[var(--ns-brass)]" onClick={() => setStep('brand')}>
              Back
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

function ChoiceButton({
  title,
  detail,
  onClick,
  brandId,
  modelId,
}: {
  title: string;
  detail: string;
  onClick: () => void;
  brandId?: string;
  modelId?: string;
}) {
  return (
    <button
      type="button"
      className="rounded border border-[var(--ns-line)] bg-[var(--ns-panel)] px-5 py-5 text-left hover:border-[var(--ns-brass)]"
      data-brand={brandId}
      data-model={modelId}
      onClick={onClick}
    >
      <span className="block text-xl font-semibold text-[var(--ns-text)]">{title}</span>
      <span className="mt-1 block text-sm text-[var(--ns-muted)]">{detail}</span>
    </button>
  );
}
