import { useEffect, useRef, useState } from 'react';
import {
  designChatRequestSchema,
  designGenerateRequestSchema,
  type NodeGraph,
  type PrinterProfile,
} from '@nodestudio/shared';
import type { DesignClient } from '../design/client';
import { featureFloor } from '../geometry/process-rules';

interface TranscriptItem {
  role: 'user' | 'assistant';
  content: string;
}

export function Meshy({
  profile,
  client,
  disabled,
  onGraph,
}: {
  profile: PrinterProfile;
  client: DesignClient;
  disabled?: boolean;
  onGraph: (graph: NodeGraph) => void;
}) {
  const [messages, setMessages] = useState<TranscriptItem[]>([]);
  const [draft, setDraft] = useState('');
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const kinematicsRef = useRef(profile.kinematics);
  const resin = profile.kinematics === 'MSLA';
  const floor = featureFloor(profile);
  const hint = resin
    ? `MSLA vat ${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm. ${profile.xyResolutionMicrons} µm XY, layers from ${profile.minLayerHeightMm} mm. Resin has no nozzle.`
    : `FDM bed ${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm. Wall floor ${floor.minXyMm} mm (2 × ${profile.nozzleDiameterMm} mm nozzle).`;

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

  async function send(): Promise<void> {
    const content = draft.trim().slice(0, 32_000);
    if (!content || busy || disabled) return;
    const history = messages
      .filter((message) => message.content.trim().length > 0)
      .slice(-40)
      .map((message) => ({ role: message.role, content: message.content }));
    const request = designChatRequestSchema.safeParse({
      ...(sessionId ? { sessionId } : {}),
      printerProfile: profile,
      messages: [...history, { role: 'user' as const, content }],
    });
    if (!request.success) {
      setError(request.error.issues[0]?.message ?? 'Message is invalid.');
      return;
    }
    setDraft('');
    setError(null);
    setBusy(true);
    setMessages((current) => [...current, { role: 'user', content }, { role: 'assistant', content: '' }]);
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
    const prompt = (draft.trim() || lastUserText()).slice(0, 16_000);
    if (!prompt || busy || disabled) return;
    const request = designGenerateRequestSchema.safeParse({
      ...(sessionId ? { sessionId } : {}),
      printerProfile: profile,
      prompt,
    });
    if (!request.success) {
      setError(request.error.issues[0]?.message ?? 'Prompt is invalid.');
      return;
    }
    if (draft.trim().length > 0) {
      setMessages((current) => [...current, { role: 'user', content: prompt }]);
      setDraft('');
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

  const modeLabel = client.mode === 'mock' ? 'Local mock' : 'Live API';

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-[#3a342c] bg-[#1c1915]">
      <div className="border-b border-[#3a342c] px-3 py-3">
        <h2 className="text-sm font-semibold tracking-wide">Meshy</h2>
        <p className="mt-1 text-xs text-[#c4a36a]" data-design-mode={client.mode}>
          {modeLabel}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-[#b3a89a]">{hint}</p>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3" role="log" aria-live="polite">
        {messages.length === 0 ? (
          <p className="text-xs leading-relaxed text-[#b3a89a]">
            {resin
              ? 'Describe a resin part to Meshy. Generate Model on Plate builds a graph for this vat.'
              : 'Describe a part to Meshy. Generate Model on Plate builds a graph for this bed.'}
          </p>
        ) : null}
        {messages.map((message, index) => (
          <p
            key={`${message.role}-${index}`}
            className={`whitespace-pre-wrap rounded px-2 py-1.5 text-sm leading-relaxed ${
              message.role === 'user' ? 'ml-4 bg-[#3a2c18]' : 'mr-4 bg-[#241f1a] text-[#f4efe6]'
            }`}
          >
            {message.content || (message.role === 'assistant' && busy ? '…' : '')}
          </p>
        ))}
      </div>
      {error ? <p className="px-3 pb-1 text-xs text-[#e07a5f]">{error}</p> : null}
      <form
        className="border-t border-[#3a342c] px-3 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          className="h-20 w-full resize-none rounded border border-[#3a342c] bg-[#14120f] px-2 py-1.5 text-sm text-[#f4efe6] outline-none focus:border-[#c4a36a]"
          placeholder={resin ? 'Ask Meshy about a resin part…' : 'Ask Meshy about an FDM part…'}
          aria-label="Message to Meshy"
          value={draft}
          disabled={disabled || busy}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={disabled || busy || draft.trim().length === 0}
            className="rounded border border-[#3a342c] px-2.5 py-1 text-sm text-[#f4efe6] enabled:hover:border-[#c4a36a] disabled:opacity-40"
          >
            Send
          </button>
          <button
            type="button"
            data-generate
            disabled={disabled || busy || (draft.trim().length === 0 && lastUserText().length === 0)}
            className="rounded border border-[#c4a36a] px-2.5 py-1 text-sm text-[#c4a36a] enabled:hover:bg-[#3a2c18] disabled:opacity-40"
            onClick={() => void generate()}
          >
            Generate Model on Plate
          </button>
        </div>
      </form>
    </aside>
  );
}
