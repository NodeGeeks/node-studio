import { useEffect, useMemo, useState } from 'react';
import type { NodeGraph } from '@nodestudio/shared';
import { useAuth } from './auth/use-auth';
import { AuthStatus } from './components/AuthStatus';
import { Meshy } from './components/Meshy';
import { NodeCanvas } from './components/NodeCanvas';
import { PrinterPanel } from './components/PrinterPanel';
import { Viewport } from './components/Viewport';
import { createDesignClient } from './design/client';
import { compileNodeGraph } from './geometry/compile-graph';
import { meshTo3mf, meshToStl } from './geometry/mesh-files';
import type { CompiledMesh, GeometryNotice } from './geometry/mesh';
import { bedNotices, featureNotices } from './geometry/process-rules';
import { parseMachineState, seedMachineState, serializeMachineState, type PrinterLink } from './machine-state';
import type { NodeStudioAPI } from './node-studio-api';
import { disconnectedMonitor, parsePrinterAddress, type PrinterMonitorState } from './printer/moonraker';
import { parseProject, serializeProject } from './project-file';
import { activeProfile, replaceActive, type ProfileLibrary } from './profiles';
import { createSampleGraph } from './sample-graph';
import { parseGcodeLayers, planToGcode } from './slicer/gcode';
import { planSlices, type SlicePlan } from './slicer/slice-plan';

function desktopApi(): NodeStudioAPI | null {
  return window.nodeStudioAPI ?? null;
}

function fileStem(label: string): string {
  const stem = label.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._ -]/g, '').trim();
  return stem || 'part';
}

function basename(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

function ToolbarButton({
  children,
  disabled,
  onClick,
}: {
  children: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="rounded border border-[#3a342c] px-2.5 py-1 text-sm text-[#f4efe6] enabled:hover:border-[#c4a36a] disabled:opacity-40"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

const machineStorageKey = 'nodestudio.machine.v1';

interface SliceView {
  plan: SlicePlan | null;
  gcode: string | null;
  busy: boolean;
  error: string | null;
  through: number;
}

export function App() {
  const auth = useAuth();
  const seeded = seedMachineState();
  const [library, setLibrary] = useState<ProfileLibrary>(seeded.library);
  const [link, setLink] = useState<PrinterLink>(seeded.link);
  const [machineReady, setMachineReady] = useState(false);
  const [watching, setWatching] = useState(false);
  const [monitor, setMonitor] = useState<PrinterMonitorState>(() => disconnectedMonitor('Disconnected.'));
  const [slice, setSlice] = useState<SliceView>({ plan: null, gcode: null, busy: false, error: null, through: 0 });
  const [graph, setGraph] = useState<NodeGraph>(() => createSampleGraph());
  const [compileGraph, setCompileGraph] = useState<NodeGraph>(graph);
  const [label, setLabel] = useState('Sample plate');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mesh, setMesh] = useState<CompiledMesh | null>(null);
  const [compileNotices, setCompileNotices] = useState<GeometryNotice[]>([]);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(true);

  const profile = activeProfile(library);
  const api = desktopApi();
  const meshToken = mesh ? `${mesh.triangleCount}:${mesh.bounds.max.z}` : 'none';
  const localBypass = auth.config.api === 'mock' || auth.bypass;
  const designMode = localBypass ? 'mock' : 'live';
  const client = useMemo(
    () =>
      createDesignClient({
        mode: designMode,
        apiEndpointUrl: auth.config.outputs?.ApiEndpointUrl,
        getIdToken: auth.getIdToken,
      }),
    [auth.config.outputs?.ApiEndpointUrl, auth.getIdToken, designMode],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setCompileGraph((current) => (current === graph ? current : graph));
    }, 80);
    return () => window.clearTimeout(timer);
  }, [graph]);

  useEffect(() => {
    let cancel = false;
    setCompiling(true);
    compileNodeGraph(compileGraph)
      .then((result) => {
        if (cancel) return;
        setMesh(result.mesh);
        setCompileNotices(result.notices);
        setCompileError(null);
      })
      .catch((error: unknown) => {
        if (cancel) return;
        setMesh(null);
        setCompileNotices([]);
        setCompileError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancel) setCompiling(false);
      });
    return () => {
      cancel = true;
    };
  }, [compileGraph]);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      try {
        const raw = api?.readMachine ? await api.readMachine() : window.localStorage.getItem(machineStorageKey);
        const parsed = parseMachineState(raw);
        if (!cancel) {
          setLibrary(parsed.library);
          setLink(parsed.link);
        }
      } catch {
        // The seed library stays on screen when the saved file cannot be read.
      } finally {
        if (!cancel) setMachineReady(true);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [api]);

  useEffect(() => {
    if (!machineReady) return undefined;
    const handle = window.setTimeout(() => {
      const contents = serializeMachineState({ version: 1, library, link });
      if (api?.writeMachine) {
        void api.writeMachine(contents).catch((error: unknown) => {
          setFileError(error instanceof Error ? error.message : String(error));
        });
      } else {
        window.localStorage.setItem(machineStorageKey, contents);
      }
    }, 250);
    return () => window.clearTimeout(handle);
  }, [api, library, link, machineReady]);

  useEffect(() => {
    setSlice({ plan: null, gcode: null, busy: false, error: null, through: 0 });
  }, [profile.id, meshToken]);

  useEffect(() => {
    if (!watching) return undefined;
    let cancel = false;
    const poll = async (): Promise<void> => {
      const parsed = parsePrinterAddress(link.host, link.port);
      if (!parsed.ok) {
        if (!cancel) setMonitor(disconnectedMonitor(parsed.message));
        return;
      }
      if (!api) {
        if (!cancel) setMonitor(disconnectedMonitor('Disconnected. Printer status runs in the Electron window.'));
        return;
      }
      try {
        const next = await api.queryPrinter(parsed.address);
        if (!cancel) setMonitor(next);
      } catch {
        if (!cancel) setMonitor(disconnectedMonitor('Disconnected. The printer did not answer.'));
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 4_000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [api, link.host, link.port, watching]);

  const notices = useMemo(() => {
    const printerNotices = [...featureNotices(graph, profile)];
    if (mesh) printerNotices.push(...bedNotices(mesh.bounds, profile));
    return [...compileNotices, ...printerNotices];
  }, [compileNotices, graph, mesh, profile]);

  async function onSave(): Promise<void> {
    if (!api) return;
    try {
      const contents = serializeProject({ printerProfile: profile, graph });
      const result = await api.saveProject(contents);
      if (!result.canceled && result.filePath) {
        setLabel(basename(result.filePath));
        setFileError(null);
      }
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  async function onOpen(): Promise<void> {
    if (!api) return;
    try {
      const result = await api.loadProject();
      if (result.canceled || !result.contents) return;
      const project = parseProject(result.contents);
      setLibrary((current) => replaceActive(current, project.printerProfile));
      setGraph(project.graph);
      setLabel(basename(result.filePath ?? 'project.nodestudio'));
      setProfileError(null);
      setFileError(null);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  async function onExport(format: 'stl' | '3mf'): Promise<void> {
    if (!api || !mesh) return;
    try {
      const bytes = format === 'stl' ? meshToStl(mesh) : meshTo3mf(mesh);
      const result = await api.exportMesh({
        format,
        bytes,
        suggestedName: `${fileStem(label)}.${format}`,
      });
      if (!result.canceled) setFileError(null);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  async function onExportGcode(): Promise<void> {
    if (!api || !slice.gcode) return;
    try {
      const result = await api.exportGcode({
        contents: slice.gcode,
        suggestedName: `${fileStem(label)}.gcode`,
      });
      if (!result.canceled) setFileError(null);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  async function onSlice(): Promise<void> {
    if (!mesh) return;
    const plan = planSlices({ bounds: mesh.bounds, profile });
    setSlice({
      plan,
      gcode: planToGcode(plan, profile),
      busy: profile.kinematics === 'FDM' && Boolean(api),
      error: null,
      through: Math.max(0, plan.layers.length - 1),
    });
    if (!api || profile.kinematics !== 'FDM') return;
    try {
      const result = await api.sliceMesh({ bytes: meshToStl(mesh), profile });
      if (result.gcode) {
        const parsed = parseGcodeLayers(result.gcode);
        if (parsed.layers.length > 0) {
          setSlice({
            plan: { ...parsed, note: result.hint ?? `Sliced with ${result.slicer === 'orca' ? 'OrcaSlicer' : 'PrusaSlicer'}.` },
            gcode: result.gcode,
            busy: false,
            error: result.error,
            through: parsed.layers.length - 1,
          });
          return;
        }
      }
      setSlice((current) => ({
        ...current,
        busy: false,
        error: result.error,
        plan: current.plan ? { ...current.plan, note: result.hint ?? current.plan.note } : current.plan,
      }));
    } catch (error) {
      setSlice((current) => ({
        ...current,
        busy: false,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-[#3a342c] bg-[#1c1915] px-4 py-2">
        <div
          className="h-3 w-3 rounded-sm"
          style={{ background: profile.kinematics === 'MSLA' ? '#7ad7e2' : '#e39b3a' }}
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold tracking-wide">NodeStudio</p>
          <p className="truncate text-xs text-[#b3a89a]">{label}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {auth.ready ? (
            <AuthStatus
              config={auth.config}
              bypass={auth.bypass}
              session={auth.session}
              error={auth.authError}
              onSignIn={() => void auth.signIn()}
              onSignOut={() => void auth.signOut()}
              onBypass={auth.useLocalBypass}
              onLeaveBypass={auth.leaveBypass}
            />
          ) : (
            <span className="text-xs text-[#b3a89a]">Checking sign-in…</span>
          )}
          <ToolbarButton onClick={() => void onOpen()} disabled={!api}>
            Open
          </ToolbarButton>
          <ToolbarButton onClick={() => void onSave()} disabled={!api}>
            Save
          </ToolbarButton>
          <ToolbarButton onClick={() => void onExport('stl')} disabled={!api || !mesh}>
            Export STL
          </ToolbarButton>
          <ToolbarButton onClick={() => void onExport('3mf')} disabled={!api || !mesh}>
            Export 3MF
          </ToolbarButton>
          <ToolbarButton onClick={() => void onExportGcode()} disabled={!api || !slice.gcode}>
            Export G-code
          </ToolbarButton>
          <ToolbarButton
            onClick={() => {
              setGraph(createSampleGraph());
              setLabel('Sample plate');
              setFileError(null);
            }}
          >
            Sample
          </ToolbarButton>
        </div>
      </header>
      {fileError ? <p className="border-b border-[#3a342c] px-4 py-1 text-xs text-[#e07a5f]">{fileError}</p> : null}
      {!api ? (
        <p className="border-b border-[#3a342c] px-4 py-1 text-xs text-[#b3a89a]">
          File dialogs and Cognito sign-in run in the Electron window (`npm run dev`). Meshy still uses the local mock.
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <PrinterPanel
          library={library}
          onLibrary={(next) => {
            setLibrary(next);
            setProfileError(null);
          }}
          error={profileError}
          onInvalid={(message) => setProfileError(message || null)}
          canSlice={Boolean(mesh) && !compiling}
          slicing={slice.busy}
          sliceNote={[slice.plan?.note, slice.error].filter((item) => item && item.length > 0).join(' ')}
          onSlice={() => void onSlice()}
          link={link}
          onLink={(next) => {
            setLink(next);
            if (next.host !== link.host || next.port !== link.port) {
              setWatching(false);
              setMonitor(disconnectedMonitor('Disconnected.'));
            }
          }}
          monitor={monitor}
          watching={watching}
          onConnect={() => setWatching(true)}
          onDisconnect={() => {
            setWatching(false);
            setMonitor(disconnectedMonitor('Disconnected.'));
          }}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-[1.15]">
            <Viewport
              volume={profile.buildVolumeMm}
              kinematics={profile.kinematics}
              mesh={mesh}
              notices={notices}
              compiling={compiling}
              error={compileError}
              layers={slice.plan?.layers ?? null}
              layerThrough={slice.through}
              onLayerThrough={(through) => setSlice((current) => ({ ...current, through }))}
            />
          </div>
          <div className="min-h-64 flex-1 border-t border-[#3a342c]">
            <NodeCanvas graph={graph} profile={profile} onChange={setGraph} />
          </div>
        </div>
        <Meshy
          profile={profile}
          client={client}
          disabled={!auth.ready}
          onGraph={(next) => {
            setGraph(next);
            setLabel('Generated part');
            setFileError(null);
          }}
        />
      </div>
    </div>
  );
}
