import { useState } from 'react';
import { machinesForJob, type MakerJob } from '../job';

type Step = 'job' | 'print' | 'machine';

export function FirstRun({
  onComplete,
  onCancel,
}: {
  onComplete: (choice: { job: MakerJob; machineId: string; customMachine: boolean }) => void;
  onCancel?: () => void;
}) {
  const [step, setStep] = useState<Step>('job');
  const [job, setJob] = useState<MakerJob | null>(null);

  function pickJob(next: MakerJob): void {
    setJob(next);
    setStep('machine');
  }

  return (
    <div className="flex h-full min-h-0 items-center justify-center bg-[#14120f] px-6" data-first-run={step}>
      <div className="w-full max-w-3xl">
        <p className="text-sm font-semibold tracking-wide text-[#c4a36a]">NodeStudio</p>
        {step === 'job' ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-wide">Which job?</h1>
            <p className="mt-2 text-sm text-[#b3a89a]">Pick the machine you want to use. You can change this later.</p>
            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              <ChoiceButton title="Print" detail="Filament or resin" onClick={() => setStep('print')} />
              <ChoiceButton title="Mill" detail="Cut a part on a mill" onClick={() => pickJob('mill')} />
              <ChoiceButton title="Laser" detail="Engrave or cut" onClick={() => pickJob('laser')} />
            </div>
            {onCancel ? (
              <button type="button" className="mt-6 text-sm text-[#c4a36a]" onClick={onCancel}>
                Keep current job
              </button>
            ) : null}
          </>
        ) : null}
        {step === 'print' ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-wide">Filament or resin?</h1>
            <p className="mt-2 text-sm text-[#b3a89a]">Filament uses a nozzle. Resin uses a vat and has no nozzle.</p>
            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              <ChoiceButton title="Filament" detail="Slice, then export G-code" onClick={() => pickJob('filament')} />
              <ChoiceButton title="Resin" detail="Slice, then export SL1" onClick={() => pickJob('resin')} />
            </div>
            <button type="button" className="mt-6 text-sm text-[#c4a36a]" onClick={() => setStep('job')}>
              Back
            </button>
          </>
        ) : null}
        {step === 'machine' && job ? (
          <>
            <h1 className="mt-3 text-3xl font-semibold tracking-wide">Which machine?</h1>
            <p className="mt-2 text-sm text-[#b3a89a]">
              {job === 'filament'
                ? 'Default FDM is ready for a first print. Tall gantry and Custom stay available.'
                : job === 'resin'
                  ? 'Default MSLA is ready for a first resin print. Custom sets the vat size.'
                  : job === 'mill'
                    ? 'Default CNC mill is ready for a first path. Custom sets the work area.'
                    : 'Default laser is ready for a first path. Custom sets the work area.'}
            </p>
            <div className="mt-8 grid gap-3">
              {machinesForJob(job).map((machine) => (
                <ChoiceButton
                  key={machine.id}
                  title={machine.name}
                  detail={machine.detail}
                  onClick={() =>
                    onComplete({
                      job,
                      machineId: machine.id,
                      customMachine: machine.id === 'custom',
                    })
                  }
                />
              ))}
            </div>
            <button
              type="button"
              className="mt-6 text-sm text-[#c4a36a]"
              onClick={() => setStep(job === 'filament' || job === 'resin' ? 'print' : 'job')}
            >
              Back
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

function ChoiceButton({ title, detail, onClick }: { title: string; detail: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="rounded border border-[#3a342c] bg-[#1c1915] px-5 py-5 text-left hover:border-[#c4a36a]"
      onClick={onClick}
    >
      <span className="block text-xl font-semibold text-[#f4efe6]">{title}</span>
      <span className="mt-1 block text-sm text-[#b3a89a]">{detail}</span>
    </button>
  );
}
