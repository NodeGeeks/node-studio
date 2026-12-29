import { useEffect, useRef, useState } from 'react';
import {
  designChatRequestSchema,
  designGenerateRequestSchema,
  type NodeGraph,
  type PrinterProfile,
} from '@nodestudio/shared';
import type { DesignClient } from '../design/client';
import { referenceImageFromBytes, type PreparedReference } from '../design/reference-image';
import { featureFloor } from '../geometry/process-rules';

interface TranscriptItem {
  role: 'user' | 'assistant';
  content: string;
  imageName?: string;
}

export function Meshy({
  profile,
  client,
  disabled,
  signedIn,
  onGraph,
  hint,
  plain = false,
}: {
  profile: PrinterProfile;
  client: DesignClient;
  disabled?: boolean;
  signedIn: boolean;
  onGraph: (graph: NodeGraph) => void;
  hint?: string;
  plain?: boolean;
}) {
  const [messages, setMessages] = useState<TranscriptItem[]>([]);
  const [draft, setDraft] = useState('');
  const [image, setImage] = useState<PreparedReference | null>(null);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const kinematicsRef = useRef(profile.kinematics);
  const floor = featureFloor(profile);
  const volume = `${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm`;
  const technicalHint =
    profile.kinematics === 'MSLA'
      ? `MSLA vat ${volume}. ${profile.xyResolutionMicrons} µm XY, layers from ${profile.minLayerHeightMm} mm. Resin has no nozzle.`
      : profile.kinematics === 'CNC'
        ? `CNC work area ${volume}. Tool ${profile.toolDiameterMm} mm, stepdown ${profile.stepdownMm} mm. No nozzle.`
        : profile.kinematics === 'LASER'
          ? `Laser work area ${volume}. ${profile.laserMode}, S${profile.laserPowerS}, ${profile.laserSpeedMmMin} mm/min. No nozzle.`
          : `FDM bed ${volume}. Wall floor ${floor.minXyMm} mm (2 × ${profile.nozzleDiameterMm} mm nozzle).`;
  const shownHint = hint ?? technicalHint;

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, busy]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (kinematicsRef.current === profile.kinematics) return;
    kinematicsRef.current = profile.kinematics;
    abortRef.current?.abort();
    setMessages([]);
    setDraft('');
    setImage(null);
    setSessionId(undefined);
    setError(null);
    setBusy(false);
  }, [profile.kinematics]);

  function lastUserText(): string {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.role === 'user' && message.content.trim().length > 0) return message.content.trim();
    }
    return '';
  }

  async function onAttach(file: File | undefined): Promise<void> {
    if (!file) return;
    const prepared = referenceImageFromBytes(file.name, file.type, new Uint8Array(await file.arrayBuffer()));
    if ('error' in prepared) {
      setError(prepared.error);
      setImage(null);
    } else {
      setError(null);
      setImage(prepared);
    }
    if (fileRef.current) fileRef.current.value = '';
  }

  async function send(): Promise<void> {
    const typed = draft.trim().slice(0, 32_000);
    const content = typed || (image ? 'Look at this reference image.' : '');
    if (!content || busy || disabled || !signedIn) return;
    const history = messages
      .filter((message) => message.content.trim().length > 0)
      .slice(-40)
      .map((message) => ({ role: message.role, content: message.content }));
    const images = image ? [{ contentType: image.contentType, dataBase64: image.dataBase64 }] : undefined;
    const request = designChatRequestSchema.safeParse({
      ...(sessionId ? { sessionId } : {}),
      printerProfile: profile,
      messages: [...history, { role: 'user' as const, content, ...(images ? { images } : {}) }],
    });
    if (!request.success) {
      setError(request.error.issues[0]?.message ?? 'Message is invalid.');
      return;
    }
    setDraft('');
    setImage(null);
    setError(null);
    setBusy(true);
    setMessages((current) => [
      ...current,
      { role: 'user', content, ...(image ? { imageName: image.name } : {}) },
      { role: 'assistant', content: '' },
    ]);
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    try {
      await client.streamChat(
        request.data,
        (event) => {
          if (event.type === 'session' || event.type === 'done') setSessionId(event.sessionId);
          if (event.type === 'token') {
            setMessages((current) => {
              const next = [...current];
              const last = next[next.length - 1];
              if (last?.role === 'assistant') next[next.length - 1] = { role: 'assistant', content: last.content + event.text };
              return next;
            });
          }
        },
        controller.signal,
      );
    } catch (caught) {
      if (!(caught instanceof DOMException && caught.name === 'AbortError')) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setBusy(false);
    }
  }

  async function generate(): Promise<void> {
    const prompt = (draft.trim() || lastUserText() || (image ? 'Look at this reference image.' : '')).slice(0, 16_000);
    if (!prompt || busy || disabled || !signedIn) return;
    const referenceImages = image ? [{ contentType: image.contentType, dataBase64: image.dataBase64 }] : undefined;
    const request = designGenerateRequestSchema.safeParse({
      ...(sessionId ? { sessionId } : {}),
      printerProfile: profile,
      prompt,
      ...(referenceImages ? { referenceImages } : {}),
    });
    if (!request.success) {
      setError(request.error.issues[0]?.message ?? 'Prompt is invalid.');
      return;
    }
    if (draft.trim().length > 0 || image) {
      setMessages((current) => [...current, { role: 'user', content: prompt, ...(image ? { imageName: image.name } : {}) }]);
      setDraft('');
      setImage(null);
    }
    setError(null);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    try {
      const response = await client.generate(request.data, controller.signal);
      if (response.status !== 'succeeded' || !response.nodeGraph) {
        throw new Error(response.error ?? 'Generate did not return a node graph.');
      }
      onGraph(response.nodeGraph);
      setMessages((current) => [...current, { role: 'assistant', content: 'Placed this graph on the bed.' }]);
    } catch (caught) {
      if (!(caught instanceof DOMException && caught.name === 'AbortError')) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setBusy(false);
    }
  }

  const modeLabel = plain
    ? client.mode === 'mock'
      ? 'On this computer'
      : 'Signed in'
    : client.mode === 'mock'
      ? 'Local mock'
      : 'Live API';

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-[var(--ns-line)] bg-[var(--ns-panel)]">
      <div className="border-b border-[var(--ns-line)] px-3 py-3">
        <h2 className="text-sm font-semibold tracking-wide">Meshy</h2>
        <p className="mt-1 text-xs text-[var(--ns-brass)]" data-design-mode={client.mode}>
          {modeLabel}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-[var(--ns-muted)]">{shownHint}</p>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3" role="log" aria-live="polite">
        {messages.length === 0 ? (
          <p className="text-xs leading-relaxed text-[var(--ns-muted)]">
            {profile.kinematics === 'MSLA'
              ? 'Describe a resin part to Meshy. Generate Model on Plate builds a graph for this vat.'
              : profile.kinematics === 'CNC'
                ? 'Describe a milled part to Meshy. Generate Model on Plate builds a graph for this work area.'
                : profile.kinematics === 'LASER'
                  ? 'Describe a laser part to Meshy. Generate Model on Plate builds a graph for this work area.'
                  : 'Describe a part to Meshy. Generate Model on Plate builds a graph for this bed.'}
          </p>
        ) : null}
        {messages.map((message, index) => (
          <p
            key={`${message.role}-${index}`}
            className={`whitespace-pre-wrap rounded px-2 py-1.5 text-sm leading-relaxed ${
              message.role === 'user' ? 'ml-4 bg-[var(--ns-accent)]' : 'mr-4 bg-[var(--ns-bubble)] text-[var(--ns-text)]'
            }`}
          >
            {message.content || (message.role === 'assistant' && busy ? '…' : '')}
            {message.imageName ? <span className="mt-1 block text-xs text-[var(--ns-brass)]">Reference image: {message.imageName}</span> : null}
          </p>
        ))}
      </div>
      {!signedIn ? (
        <p className="px-3 pb-1 text-xs text-[var(--ns-muted)]">
          {plain ? 'Sign in to use Meshy with your account.' : 'Sign in to use Meshy, or choose local bypass.'}
        </p>
      ) : null}
      {error ? <p className="px-3 pb-1 text-xs text-[var(--ns-error)]">{error}</p> : null}
      <form
        className="border-t border-[var(--ns-line)] px-3 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          className="h-20 w-full resize-none rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1.5 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
          placeholder={
            profile.kinematics === 'MSLA'
              ? 'Ask Meshy about a resin part…'
              : profile.kinematics === 'CNC'
                ? 'Ask Meshy about a milled part…'
                : profile.kinematics === 'LASER'
                  ? 'Ask Meshy about a laser part…'
                  : 'Ask Meshy about an FDM part…'
          }
          aria-label="Message to Meshy"
          value={draft}
          disabled={disabled || busy || !signedIn}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="hidden"
            data-reference-file
            onChange={(event) => {
              void onAttach(event.target.files?.[0]);
            }}
          />
          <button
            type="button"
            data-attach-reference
            disabled={disabled || busy || !signedIn}
            className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] enabled:hover:border-[var(--ns-brass)] disabled:opacity-40"
            onClick={() => fileRef.current?.click()}
          >
            Attach image
          </button>
          {image ? (
            <span className="text-xs text-[var(--ns-brass)]" data-reference-name>
              {image.name}
              <button type="button" className="ml-2 underline" onClick={() => setImage(null)}>
                Remove
              </button>
            </span>
          ) : null}
          <button
            type="submit"
            disabled={disabled || busy || !signedIn || (draft.trim().length === 0 && !image)}
            className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] enabled:hover:border-[var(--ns-brass)] disabled:opacity-40"
          >
            Send
          </button>
          <button
            type="button"
            data-generate
            disabled={disabled || busy || !signedIn || (draft.trim().length === 0 && lastUserText().length === 0 && !image)}
            className="rounded border border-[var(--ns-brass)] px-2.5 py-1 text-sm text-[var(--ns-brass)] enabled:hover:bg-[var(--ns-accent)] disabled:opacity-40"
            onClick={() => void generate()}
          >
            Generate Model on Plate
          </button>
        </div>
      </form>
    </aside>
  );
}
