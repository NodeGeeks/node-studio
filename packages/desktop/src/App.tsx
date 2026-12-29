import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './auth/use-auth';
import { AuthStatus } from './components/AuthStatus';
import { AboutView } from './components/AboutView';
import { FirstRun } from './components/FirstRun';
import { Meshy } from './components/Meshy';
import { TermsAcceptance } from './components/TermsAcceptance';
import { NodeCanvas } from './components/NodeCanvas';
import { PrinterPanel } from './components/PrinterPanel';
import { ThemeControl } from './components/ThemeControl';
import { UpdatesPanel } from './components/UpdatesPanel';
import { Viewport } from './components/Viewport';
import { createDesignClient } from './design/client';
import { compileNodeGraph } from './geometry/compile-graph';
import { bytesToBase64, meshFromStlBase64, stlToMesh } from './geometry/stl';
import { meshTo3mf, meshToStl } from './geometry/mesh-files';
import type { CompiledMesh, GeometryNotice } from './geometry/mesh';
import { compensateShrinkage, shrinkageSliceNote } from './geometry/shrinkage';
import { bedNotices, featureNotices } from './geometry/process-rules';
import { jobFromKinematics, libraryForJob, meshyHint, plainSliceNote, type MakerJob } from './job';
import { parseMachineState, seedMachineState, serializeMachineState, type PrinterLink } from './machine-state';
import type { NodeStudioAPI } from './node-studio-api';
import { TERMS_VERSION, termsAreCurrent } from './terms';
import type { ThemeChoice } from './theme';
import { applyResolvedTheme, systemPrefersDark } from './theme-dom';
import type { UpdateStatus } from './updates';
import { disconnectedMonitor, parsePrinterAddress, type PrinterMonitorState } from './printer/moonraker';
import type { DiscoveredPrinter, PrinterTarget } from './printer/types';
import { parseProject, serializeProject } from './project-file';
import { activeProfile, replaceActive, type ProfileLibrary } from './profiles';
import {
  addPlateModel,
  clampPlate,
  createInitialPlate,
  deleteModel,
  duplicateModel,
  emptyCanvasGraph,
  mergeMeshes,
  modelRotation,
  modelScale,
  moveModel,
  nextModelId,
  offsetBounds,
  orientedBounds,
  placeOnPlate,
  plateFromSaved,
  rotateModelZ,
  scaleModel,
  selectModel,
  setGeneratedGraph,
  transformMesh,
  updateModelGraph,
  type PlateState,
} from './plate/plate';
import { sampleStlCatalog } from './plate/sample-files';
import type { SampleKind } from './plate/samples';
import { isCamKinematics, type PrinterProfile } from '@nodestudio/shared';
import { motionSummary } from './slicer/axis-motion';
import { planCamJob } from './slicer/cam';
import { parseGcodeLayers, planToGcode } from './slicer/gcode';
import {
  clampFilamentSupports,
  planFilamentSlice,
  type FilamentSupportSettings,
} from './slicer/filament-supports';
import { resinSliceArchive, resinSliceToText, resinTimeNote, sliceResin, type ResinLayerImage } from './slicer/resin-slice';
import {
  addManualSupportBridge,
  defaultResinSupportSettings,
  generateResinSupports,
  resinSupportMesh,
  resinSupportNote,
  settingsForStyle,
  type ResinSupportPlan,
  type ResinSupportSettings,
} from './slicer/resin-supports';
import { type SlicePlan } from './slicer/slice-plan';
import { loadAccountProject, projectStorageNote, saveAccountProject } from './sync/project-sync';

function desktopApi(): NodeStudioAPI | null {
  return window.nodeStudioAPI ?? null;
}

function timeNote(profile: PrinterProfile, plan: SlicePlan): string {
  if (plan.layers.length === 0) return '';
  if (profile.kinematics === 'MSLA') return resinTimeNote(profile, plan.layers.length);
  return motionSummary(profile, plan);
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
      className="rounded border border-[var(--ns-line)] px-2.5 py-1 text-sm text-[var(--ns-text)] enabled:hover:border-[var(--ns-brass)] disabled:opacity-40"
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
  resinLayers: ResinLayerImage[] | null;
}

export function App() {
  const auth = useAuth();
  const seeded = seedMachineState();
  const [library, setLibrary] = useState<ProfileLibrary>(seeded.library);
  const [link, setLink] = useState<PrinterLink>(seeded.link);
  const [job, setJob] = useState<MakerJob | null>(seeded.job);
  const [advanced, setAdvanced] = useState(seeded.advanced);
  const [graphOpen, setGraphOpen] = useState(seeded.graphOpen);
  const [customMachine, setCustomMachine] = useState(seeded.customMachine);
  const [theme, setTheme] = useState<ThemeChoice>(seeded.theme);
  const [filamentSupports, setFilamentSupports] = useState<FilamentSupportSettings>(seeded.filamentSupports);
  const [termsAcceptedVersion, setTermsAcceptedVersion] = useState<string | null>(seeded.termsAcceptedVersion);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [changingJob, setChangingJob] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [lookOnOpen, setLookOnOpen] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [machineReady, setMachineReady] = useState(false);
  const [watching, setWatching] = useState(false);
  const [monitor, setMonitor] = useState<PrinterMonitorState>(() => disconnectedMonitor('Disconnected.'));
  const [sending, setSending] = useState(false);
  const [cameraSnapshot, setCameraSnapshot] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredPrinter[]>([]);
  const [slice, setSlice] = useState<SliceView>({
    plan: null,
    gcode: null,
    busy: false,
    error: null,
    through: 0,
    resinLayers: null,
  });
  const [plate, setPlate] = useState<PlateState>(() => createInitialPlate());
  const [label, setLabel] = useState('Sample plate');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [projectNote, setProjectNote] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [meshes, setMeshes] = useState<Record<string, CompiledMesh>>({});
  const [compileNotices, setCompileNotices] = useState<GeometryNotice[]>([]);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(true);
  const [compileKey, setCompileKey] = useState<string | null>(null);
  const [supportSettings, setSupportSettings] = useState<ResinSupportSettings>(defaultResinSupportSettings);
  const [supportPlan, setSupportPlan] = useState<ResinSupportPlan | null>(null);
  const [supportBusy, setSupportBusy] = useState(false);
  const [pickA, setPickA] = useState('');
  const [pickB, setPickB] = useState('');

  const profile = activeProfile(library);
  const api = desktopApi();
  const fileInput = useRef<HTMLInputElement>(null);
  const graphKey = plate.models
    .map((model) =>
      model.stlBase64
        ? `${model.id}:stl:${model.stlBase64.length}:${model.stlBase64.slice(0, 32)}`
        : `${model.id}:${JSON.stringify(model.graph)}`,
    )
    .join('\n');
  const selected = plate.models.find((model) => model.id === plate.selectedId) ?? null;
  const mesh = useMemo(() => {
    const parts: CompiledMesh[] = [];
    for (const model of plate.models) {
      const compiled = meshes[model.id];
      if (!compiled) continue;
      parts.push(placeOnPlate(compiled, model));
    }
    return mergeMeshes(parts);
  }, [meshes, plate.models]);
  const printMesh = useMemo(() => {
    if (!mesh) return null;
    if (isCamKinematics(profile.kinematics)) return mesh;
    return compensateShrinkage(mesh, profile.materialShrinkagePercent);
  }, [mesh, profile.kinematics, profile.materialShrinkagePercent]);
  const meshToken = mesh
    ? `${mesh.triangleCount}:${mesh.bounds.min.x}:${mesh.bounds.min.y}:${mesh.bounds.max.x}:${mesh.bounds.max.y}:${mesh.bounds.max.z}`
    : 'none';
  const viewModels = useMemo(
    () =>
      plate.models.flatMap((model) => {
        const compiled = meshes[model.id];
        if (!compiled) return [];
        return [
          {
            id: model.id,
            name: model.name,
            mesh: transformMesh(compiled, modelRotation(model), modelScale(model)),
            offsetMm: model.offsetMm,
            rotationZDeg: modelRotation(model),
            uniformScale: modelScale(model),
            selected: model.id === plate.selectedId,
          },
        ];
      }),
    [meshes, plate.models, plate.selectedId],
  );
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
    const timer = window.setTimeout(() => setCompileKey(graphKey), 80);
    return () => window.clearTimeout(timer);
  }, [graphKey]);

  useEffect(() => {
    if (compileKey === null) return undefined;
    let cancel = false;
    const models = plate.models;
    setCompiling(true);
    void (async () => {
      const next: Record<string, CompiledMesh> = {};
      const notices: GeometryNotice[] = [];
      let failed: string | null = null;
      for (const model of models) {
        try {
          if (model.stlBase64) {
            next[model.id] = meshFromStlBase64(model.stlBase64);
            continue;
          }
          const result = await compileNodeGraph(model.graph);
          if (cancel) return;
          if (result.mesh) next[model.id] = result.mesh;
          notices.push(...result.notices);
        } catch (error: unknown) {
          failed = error instanceof Error ? error.message : String(error);
        }
      }
      if (cancel) return;
      setMeshes(next);
      setCompileNotices(notices);
      setCompileError(failed);
      setCompiling(false);
    })();
    return () => {
      cancel = true;
    };
    // compileKey already encodes every model graph. Offset changes must not recompile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compileKey]);

  useEffect(() => {
    const boundsById: Record<string, CompiledMesh['bounds']> = {};
    for (const [id, compiled] of Object.entries(meshes)) boundsById[id] = compiled.bounds;
    setPlate((current) => clampPlate(current, boundsById, profile.buildVolumeMm));
  }, [meshes, profile.buildVolumeMm]);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      try {
        const raw = api?.readMachine ? await api.readMachine() : window.localStorage.getItem(machineStorageKey);
        const parsed = parseMachineState(raw);
        if (!cancel) {
          setLibrary(parsed.library);
          setLink(parsed.link);
          setJob(parsed.job);
          setAdvanced(parsed.advanced);
          setGraphOpen(parsed.graphOpen);
          setCustomMachine(parsed.customMachine);
          setTheme(parsed.theme);
          setFilamentSupports(parsed.filamentSupports);
          setTermsAcceptedVersion(parsed.termsAcceptedVersion);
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
      const contents = serializeMachineState({
        version: 1,
        library,
        link,
        job,
        advanced,
        graphOpen,
        customMachine,
        theme,
        filamentSupports,
        termsAcceptedVersion,
      });
      if (api?.writeMachine) {
        void api.writeMachine(contents).catch((error: unknown) => {
          setFileError(error instanceof Error ? error.message : String(error));
        });
      } else {
        window.localStorage.setItem(machineStorageKey, contents);
      }
    }, 250);
    return () => window.clearTimeout(handle);
  }, [api, library, link, job, advanced, graphOpen, customMachine, theme, filamentSupports, termsAcceptedVersion, machineReady]);

  useEffect(() => {
    const apply = (systemDark = systemPrefersDark()) => {
      applyResolvedTheme(theme, systemDark);
      if (api?.setThemeChoice) void api.setThemeChoice(theme);
    };
    apply();
    if (theme === 'system' && api?.getSystemDark) {
      void api.getSystemDark().then((systemDark) => apply(systemDark));
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMedia = () => {
      if (theme !== 'system') return;
      if (api?.getSystemDark) {
        void api.getSystemDark().then((systemDark) => apply(systemDark));
        return;
      }
      apply(media.matches);
    };
    media.addEventListener('change', onMedia);
    const stop = api?.onNativeTheme?.((systemDark) => {
      if (theme === 'system') apply(systemDark);
    });
    return () => {
      media.removeEventListener('change', onMedia);
      stop?.();
    };
  }, [api, theme]);

  useEffect(() => {
    if (!api?.getUpdateSettings) return undefined;
    let cancel = false;
    void api.getUpdateSettings().then((settings) => {
      if (cancel) return;
      setLookOnOpen(settings.lookOnOpen);
      if (settings.lookOnOpen) {
        setUpdateBusy(true);
        void api.checkForUpdates()
          .then((status) => {
            if (!cancel) setUpdateStatus(status);
          })
          .catch(() => {
            if (!cancel) {
              setUpdateStatus({
                phase: 'error',
                currentVersion: '',
                latestVersion: null,
                message: 'Could not check for a new version. Try again later.',
                canDownload: false,
                canInstall: false,
                canOpenRelease: true,
              });
            }
          })
          .finally(() => {
            if (!cancel) setUpdateBusy(false);
          });
      }
    });
    const stop = api.onUpdateStatus?.((status) => {
      if (!cancel) setUpdateStatus(status);
    });
    return () => {
      cancel = true;
      stop?.();
    };
  }, [api]);

  useEffect(() => {
    setSlice({ plan: null, gcode: null, busy: false, error: null, through: 0, resinLayers: null });
    setSupportPlan(null);
    setPickA('');
    setPickB('');
  }, [profile.id, meshToken]);

  useEffect(() => {
    if (profile.kinematics !== 'FDM') return;
    setFilamentSupports((current) => clampFilamentSupports(current, profile.nozzleDiameterMm));
  }, [profile.kinematics, profile.nozzleDiameterMm]);

  function currentMachineState(nextTerms = termsAcceptedVersion) {
    return {
      version: 1 as const,
      library,
      link,
      job,
      advanced,
      graphOpen,
      customMachine,
      theme,
      filamentSupports,
      termsAcceptedVersion: nextTerms,
    };
  }

  function persistMachineState(nextTerms = termsAcceptedVersion): void {
    const contents = serializeMachineState(currentMachineState(nextTerms));
    if (api?.writeMachine) {
      void api.writeMachine(contents).catch((error: unknown) => {
        setFileError(error instanceof Error ? error.message : String(error));
      });
    } else {
      window.localStorage.setItem(machineStorageKey, contents);
    }
  }

  function agreeToTerms(): void {
    setTermsAcceptedVersion(TERMS_VERSION);
    persistMachineState(TERMS_VERSION);
  }

  function declineTerms(): void {
    if (api?.quitApp) {
      void api.quitApp();
      return;
    }
    window.close();
  }

  function applyJob(next: { job: MakerJob; machineId: string; customMachine: boolean }): void {
    setLibrary((current) => libraryForJob(current, next.job, next.machineId));
    setJob(next.job);
    setCustomMachine(next.customMachine);
    setChangingJob(false);
    setAdvanced(false);
    setGraphOpen(false);
  }

  function printerTarget(): PrinterTarget | null {
    const parsed = parsePrinterAddress(link.host, link.port);
    if (!parsed.ok) return null;
    return {
      protocol: link.protocol,
      host: parsed.address.host,
      port: parsed.address.port,
      apiKey: link.apiKey,
      username: link.username,
      serial: link.serial,
    };
  }

  useEffect(() => {
    if (!watching) return undefined;
    let cancel = false;
    const poll = async (): Promise<void> => {
      const parsed = parsePrinterAddress(link.host, link.port);
      if (!parsed.ok) {
        if (!cancel) setMonitor(disconnectedMonitor(parsed.message, link.protocol));
        return;
      }
      if (!api) {
        if (!cancel) setMonitor(disconnectedMonitor('Disconnected. Printer status runs in the Electron window.', link.protocol));
        return;
      }
      try {
        const next = await api.queryPrinter({
          protocol: link.protocol,
          host: parsed.address.host,
          port: parsed.address.port,
          apiKey: link.apiKey,
          username: link.username,
          serial: link.serial,
        });
        if (!cancel) setMonitor(next);
      } catch {
        if (!cancel) setMonitor(disconnectedMonitor('Disconnected. The printer did not answer.', link.protocol));
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 4_000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [api, link.host, link.port, link.protocol, link.apiKey, link.username, link.serial, watching]);

  useEffect(() => {
    if (!watching || monitor.connection !== 'connected' || !api?.readPrinterCamera) {
      setCameraSnapshot(null);
      return undefined;
    }
    if (link.cameraUrl.trim()) {
      setCameraSnapshot(null);
      return undefined;
    }
    let cancel = false;
    const pull = async (): Promise<void> => {
      const target = printerTarget();
      if (!target) return;
      try {
        const frame = await api.readPrinterCamera(target);
        if (!cancel) setCameraSnapshot(frame?.dataUrl ?? null);
      } catch {
        if (!cancel) setCameraSnapshot(null);
      }
    };
    void pull();
    const timer = window.setInterval(() => void pull(), 3_000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [api, link, monitor.connection, watching]);

  const notices = useMemo(() => {
    const printerNotices: GeometryNotice[] = [];
    for (const model of plate.models) {
      if (!model.stlBase64) printerNotices.push(...featureNotices(model.graph, profile));
      const compiled = meshes[model.id];
      if (compiled) {
        const oriented = orientedBounds(compiled.bounds, modelRotation(model), modelScale(model));
        printerNotices.push(...bedNotices(offsetBounds(oriented, model.offsetMm), profile));
      }
    }
    return [...compileNotices, ...printerNotices];
  }, [compileNotices, meshes, plate.models, profile]);

  async function onSave(): Promise<void> {
    if (!api) return;
    try {
      const contents = serializeProject({
        printerProfile: profile,
        graph: selected?.graph ?? plate.models[0]?.graph ?? emptyCanvasGraph(),
        models: plate.models,
      });
      const result = await api.saveProject(contents);
      if (!result.canceled && result.filePath) {
        setLabel(basename(result.filePath));
        setFileError(null);
        setProjectNote(projectStorageNote('disk', 'saved'));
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
      setPlate(plateFromSaved(project.graph, project.models));
      setLabel(basename(result.filePath ?? 'project.nodestudio'));
      setProfileError(null);
      setFileError(null);
      setProjectNote(projectStorageNote('disk', 'opened'));
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  function currentProject(): string {
    return serializeProject({
      printerProfile: profile,
      graph: selected?.graph ?? plate.models[0]?.graph ?? emptyCanvasGraph(),
      models: plate.models,
    });
  }

  async function onSaveAccount(): Promise<void> {
    const endpoint = auth.config.outputs?.ApiEndpointUrl;
    if (localBypass || !endpoint || !mesh) return;
    setSyncing(true);
    try {
      const token = await auth.getIdToken();
      if (!token) throw new Error('Sign in before saving a project to your account.');
      const saved = await saveAccountProject({ endpoint, token, project: currentProject(), mesh: meshToStl(mesh) });
      setFileError(null);
      setProjectNote(projectStorageNote('account', 'saved', saved.projectKey));
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    } finally {
      setSyncing(false);
    }
  }

  async function onOpenAccount(): Promise<void> {
    const endpoint = auth.config.outputs?.ApiEndpointUrl;
    if (localBypass || !endpoint) return;
    setSyncing(true);
    try {
      const token = await auth.getIdToken();
      if (!token) throw new Error('Sign in before opening a project from your account.');
      const loaded = await loadAccountProject({ endpoint, token });
      if (loaded.mesh.byteLength === 0) throw new Error('The saved mesh was empty.');
      const project = parseProject(loaded.project);
      setLibrary((current) => replaceActive(current, project.printerProfile));
      setPlate(plateFromSaved(project.graph, project.models));
      setLabel('Account project');
      setProfileError(null);
      setFileError(null);
      setProjectNote(`${projectStorageNote('account', 'opened', loaded.projectKey)} Mesh ${loaded.meshKey}.`);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    } finally {
      setSyncing(false);
    }
  }

  async function onExport(format: 'stl' | '3mf'): Promise<void> {
    if (!api || !printMesh) return;
    try {
      const bytes = format === 'stl' ? meshToStl(printMesh) : meshTo3mf(printMesh);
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

  async function onExportResin(): Promise<void> {
    if (!api || !printMesh || profile.kinematics !== 'MSLA') return;
    setSlice((current) => ({ ...current, busy: true, error: null }));
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    try {
      const file = await resinSliceArchive({
        mesh: printMesh,
        profile,
        bed: { x: profile.buildVolumeMm.x, y: profile.buildVolumeMm.y },
        jobName: fileStem(label),
        supports: supportPlan,
      });
      const result = await api.exportSlice({
        bytes: file.bytes,
        suggestedName: `${fileStem(label)}.${file.extension}`,
        extension: file.extension,
      });
      if (!result.canceled) setFileError(null);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    } finally {
      setSlice((current) => ({ ...current, busy: false }));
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

  function withShrinkageNote(note: string): string {
    if (isCamKinematics(profile.kinematics)) return note;
    return [note, shrinkageSliceNote(profile.materialShrinkagePercent)].filter((item) => item.length > 0).join(' ');
  }

  const supportPreview = useMemo(() => (supportPlan ? resinSupportMesh(supportPlan) : null), [supportPlan]);

  function rebuildSupports(settings: ResinSupportSettings, keepManual: ResinSupportPlan | null): void {
    if (!printMesh || profile.kinematics !== 'MSLA') return;
    const next = generateResinSupports({ mesh: printMesh, profile, settings });
    const manual = keepManual?.bridges.filter((bridge) => bridge.manual) ?? [];
    let plan = next;
    for (const bridge of manual) {
      if (plan.supports.some((support) => support.id === bridge.aId) && plan.supports.some((support) => support.id === bridge.bId)) {
        plan = addManualSupportBridge(plan, bridge.aId, bridge.bId);
      }
    }
    setSupportPlan(plan);
    setSlice({ plan: null, gcode: null, busy: false, error: null, through: 0, resinLayers: null });
  }

  async function onGenerateSupports(): Promise<void> {
    if (!printMesh || profile.kinematics !== 'MSLA') return;
    setSupportBusy(true);
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    try {
      rebuildSupports(supportSettings, supportPlan);
      setPickA('');
      setPickB('');
    } finally {
      setSupportBusy(false);
    }
  }

  function onSupportSettings(next: ResinSupportSettings): void {
    const settings = next.style !== supportSettings.style ? settingsForStyle(next.style, next.bridges) : next;
    setSupportSettings(settings);
    if (supportPlan) rebuildSupports(settings, supportPlan);
  }

  function onPickSupport(id: string): void {
    if (!pickA || (pickA && pickB)) {
      setPickA(id);
      setPickB('');
      return;
    }
    if (id === pickA) return;
    setPickB(id);
  }

  function onManualSupport(): void {
    if (!supportPlan || !pickA || !pickB) return;
    setSupportPlan(addManualSupportBridge(supportPlan, pickA, pickB));
    setSlice({ plan: null, gcode: null, busy: false, error: null, through: 0, resinLayers: null });
  }

  async function onSlice(): Promise<void> {
    if (!printMesh) return;
    if (isCamKinematics(profile.kinematics)) {
      const job = planCamJob(printMesh, profile);
      setSlice({
        plan: job.plan,
        gcode: job.gcode,
        busy: false,
        error: job.gcode.length === 0 ? job.plan.note : null,
        through: Math.max(0, job.plan.layers.length - 1),
        resinLayers: null,
      });
      return;
    }
    if (profile.kinematics === 'MSLA') {
      setSlice((current) => ({ ...current, busy: true, error: null }));
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      const resin = sliceResin({
        mesh: printMesh,
        profile,
        bed: { x: profile.buildVolumeMm.x, y: profile.buildVolumeMm.y },
        supports: supportPlan,
      });
      setSlice({
        plan: {
          ...resin.plan,
          note: withShrinkageNote([resin.plan.note, resinSupportNote(supportPlan)].join(' ')),
        },
        gcode: resinSliceToText(resin),
        busy: false,
        error: null,
        through: Math.max(0, resin.layers.length - 1),
        resinLayers: resin.layers,
      });
      return;
    }
    const supports = clampFilamentSupports(filamentSupports, profile.nozzleDiameterMm);
    setSlice((current) => ({ ...current, busy: true, error: null }));
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    const plan = planFilamentSlice({ mesh: printMesh, profile, supports });
    setSlice({
      plan: { ...plan, note: withShrinkageNote(plan.note) },
      gcode: planToGcode(plan, profile),
      busy: Boolean(api),
      error: null,
      through: Math.max(0, plan.layers.length - 1),
      resinLayers: null,
    });
    if (!api || profile.kinematics !== 'FDM') return;
    try {
      const result = await api.sliceMesh({ bytes: meshToStl(printMesh), profile, supports });
      if (result.gcode) {
        const parsed = parseGcodeLayers(result.gcode);
        if (parsed.layers.length > 0) {
          setSlice({
            plan: {
              ...parsed,
              note: withShrinkageNote(result.hint ?? `Sliced with ${result.slicer === 'orca' ? 'OrcaSlicer' : 'PrusaSlicer'}.`),
            },
            gcode: result.gcode,
            busy: false,
            error: result.error,
            through: parsed.layers.length - 1,
            resinLayers: null,
          });
          return;
        }
      }
      setSlice((current) => ({
        ...current,
        busy: false,
        error: result.error,
        plan: current.plan
          ? {
              ...current.plan,
              note:
                result.hint && !current.plan.note.includes(result.hint)
                  ? `${current.plan.note} ${result.hint}`
                  : current.plan.note,
            }
          : current.plan,
      }));
    } catch (error) {
      setSlice((current) => ({
        ...current,
        busy: false,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }

  async function onSendPrint(): Promise<void> {
    if (isCamKinematics(profile.kinematics)) return;
    const target = printerTarget();
    if (monitor.connection !== 'connected' || !target) {
      setMonitor(disconnectedMonitor(target ? 'Disconnected. Connect to the printer before sending a print.' : 'Enter the printer host.', link.protocol));
      return;
    }
    if (!api) {
      setMonitor(disconnectedMonitor('Disconnected. Printer commands run in the Electron window.', link.protocol));
      return;
    }
    const resinSend = profile.kinematics === 'MSLA' && link.protocol === 'prusalink';
    if (!resinSend && (profile.kinematics !== 'FDM' || !slice.gcode)) {
      setMonitor(disconnectedMonitor('Disconnected. Slice an FDM file before sending it.', link.protocol));
      return;
    }
    if (resinSend && !printMesh) {
      setMonitor(disconnectedMonitor('Disconnected. Slice the resin mesh before sending it.', link.protocol));
      return;
    }
    setSending(true);
    try {
      let filename = `${fileStem(label)}.gcode`;
      let gcode = slice.gcode ?? '';
      let bytes: Uint8Array | undefined;
      if (resinSend && printMesh) {
        const file = await resinSliceArchive({
          mesh: printMesh,
          profile,
          bed: { x: profile.buildVolumeMm.x, y: profile.buildVolumeMm.y },
          jobName: fileStem(label),
          supports: supportPlan,
        });
        filename = `${fileStem(label)}.${file.extension}`;
        gcode = '';
        bytes = file.bytes;
      } else if (link.protocol === 'bambu' && slice.gcode) {
        bytes = new TextEncoder().encode(slice.gcode);
      }
      const result = await api.printOnPrinter({
        ...target,
        filename,
        gcode,
        bytes,
      });
      if (!result.started || result.connection === 'disconnected') {
        setMonitor(disconnectedMonitor(result.detail, link.protocol));
        return;
      }
      setWatching(true);
      const next = await api.queryPrinter(target);
      setMonitor(next.connection === 'disconnected' ? next : { ...next, detail: result.detail });
    } catch {
      setMonitor(disconnectedMonitor('Disconnected. The printer did not answer.', link.protocol));
    } finally {
      setSending(false);
    }
  }

  async function onControlPrint(action: 'pause' | 'resume'): Promise<void> {
    const target = printerTarget();
    if (monitor.connection !== 'connected' || !target || !api) {
      setMonitor(disconnectedMonitor(target ? 'Disconnected.' : 'Enter the printer host.', link.protocol));
      return;
    }
    try {
      const result = await api.controlPrint({ ...target, action });
      if (result.connection === 'disconnected') {
        setMonitor(disconnectedMonitor(result.detail, link.protocol));
        return;
      }
      const next = await api.queryPrinter(target);
      setMonitor(next.connection === 'disconnected' ? next : { ...next, activity: action === 'pause' ? 'paused' : 'printing', detail: result.detail });
    } catch {
      setMonitor(disconnectedMonitor('Disconnected. The printer did not answer.', link.protocol));
    }
  }

  function placeStl(name: string, bytes: Uint8Array): void {
    try {
      const seated = stlToMesh(bytes);
      const base = name
        .replace(/\.stl$/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9._:-]+/g, '-')
        .replace(/^[^a-z0-9]+/, '');
      setPlate((current) => {
        const id = nextModelId(current, base || 'stl');
        return addPlateModel(
          current,
          {
            id,
            name: name.replace(/\.stl$/i, '') || 'Imported model',
            graph: emptyCanvasGraph(),
            offsetMm: { x: 0, y: 0 },
            stlBase64: bytesToBase64(bytes),
          },
          seated.bounds,
          profile.buildVolumeMm,
        );
      });
      setFileError(null);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  async function importSample(kind: SampleKind): Promise<void> {
    const item = sampleStlCatalog.find((entry) => entry.kind === kind);
    if (!item) return;
    try {
      const response = await fetch(item.url);
      if (!response.ok) throw new Error(`Could not load ${item.label}.`);
      placeStl(item.label, new Uint8Array(await response.arrayBuffer()));
    } catch (error) {
      setFileError(error instanceof Error ? error.message : String(error));
    }
  }

  async function importStlFile(): Promise<void> {
    if (api?.openStl) {
      try {
        const result = await api.openStl();
        if (result.canceled || !result.bytes) return;
        placeStl(result.fileName ?? 'Imported model', result.bytes);
      } catch (error) {
        setFileError(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    fileInput.current?.click();
  }

  const simple = !advanced;
  const meshyTechnicalHint =
    profile.kinematics === 'MSLA'
      ? `MSLA vat ${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm. ${profile.xyResolutionMicrons} µm XY, layers from ${profile.minLayerHeightMm} mm. Resin has no nozzle.`
      : profile.kinematics === 'CNC'
        ? `CNC work area ${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm. Tool ${profile.toolDiameterMm} mm, stepdown ${profile.stepdownMm} mm. No nozzle.`
        : profile.kinematics === 'LASER'
          ? `Laser work area ${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm. ${profile.laserMode}, S${profile.laserPowerS}, ${profile.laserSpeedMmMin} mm/min. No nozzle.`
          : `FDM bed ${profile.buildVolumeMm.x} × ${profile.buildVolumeMm.y} × ${profile.buildVolumeMm.z} mm. Wall floor ${(2 * profile.nozzleDiameterMm).toFixed(2)} mm (2 × ${profile.nozzleDiameterMm} mm nozzle).`;

  if (!machineReady) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--ns-muted)]" data-resolved-theme-screen>
        Opening NodeStudio…
      </div>
    );
  }

  if (!termsAreCurrent(termsAcceptedVersion)) {
    return (
      <TermsAcceptance theme={theme} onTheme={setTheme} onAgree={agreeToTerms} onDecline={declineTerms} />
    );
  }

  if (aboutOpen) {
    return (
      <AboutView
        acceptedVersion={termsAcceptedVersion}
        theme={theme}
        onTheme={setTheme}
        onClose={() => setAboutOpen(false)}
      />
    );
  }

  if (job === null || changingJob) {
    return (
      <FirstRun
        onComplete={applyJob}
        onCancel={changingJob ? () => setChangingJob(false) : undefined}
        onAbout={() => setAboutOpen(true)}
        theme={theme}
        onTheme={setTheme}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-job={job} data-advanced={advanced ? 'true' : 'false'}>
      <header className="flex flex-wrap items-center gap-2 border-b border-[var(--ns-line)] bg-[var(--ns-panel)] px-4 py-2">
        <div
          className="h-3 w-3 rounded-sm"
          style={{
            background:
              profile.kinematics === 'MSLA'
                ? '#7ad7e2'
                : profile.kinematics === 'CNC'
                  ? '#9ad48a'
                  : profile.kinematics === 'LASER'
                    ? '#e39b8a'
                    : '#e39b3a',
          }}
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold tracking-wide">NodeStudio</p>
          <p className="truncate text-xs text-[var(--ns-muted)]">{label}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {advanced && auth.ready ? (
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
          ) : advanced ? (
            <span className="text-xs text-[var(--ns-muted)]">Checking sign-in…</span>
          ) : auth.session ? (
            <AuthStatus
              config={auth.config}
              bypass={auth.bypass}
              session={auth.session}
              error={auth.authError}
              onSignIn={() => void auth.signIn()}
              onSignOut={() => void auth.signOut()}
              onBypass={auth.useLocalBypass}
              onLeaveBypass={auth.leaveBypass}
              plain
            />
          ) : null}
          <ThemeControl choice={theme} onChoice={setTheme} />
          <ToolbarButton onClick={() => setAboutOpen(true)}>About</ToolbarButton>
          <ToolbarButton onClick={() => setChangingJob(true)}>Change job</ToolbarButton>
          <div className="relative">
            <ToolbarButton onClick={() => setUpdatesOpen((current) => !current)}>Updates</ToolbarButton>
            {updatesOpen ? (
              <UpdatesPanel
                lookOnOpen={lookOnOpen}
                status={updateStatus}
                busy={updateBusy}
                onClose={() => setUpdatesOpen(false)}
                onLookOnOpen={(next) => {
                  setLookOnOpen(next);
                  if (!api?.setLookForUpdatesOnOpen) return;
                  void api.setLookForUpdatesOnOpen(next).then((settings) => {
                    setLookOnOpen(settings.lookOnOpen);
                    if (!settings.lookOnOpen) {
                      setUpdateStatus(null);
                      return;
                    }
                    setUpdateBusy(true);
                    void api.checkForUpdates()
                      .then(setUpdateStatus)
                      .catch(() => {
                        setUpdateStatus({
                          phase: 'error',
                          currentVersion: '',
                          latestVersion: null,
                          message: 'Could not check for a new version. Try again later.',
                          canDownload: false,
                          canInstall: false,
                          canOpenRelease: true,
                        });
                      })
                      .finally(() => setUpdateBusy(false));
                  });
                }}
                onCheck={() => {
                  if (!api?.checkForUpdates) return;
                  setUpdateBusy(true);
                  void api.checkForUpdates()
                    .then(setUpdateStatus)
                    .catch(() => {
                      setUpdateStatus({
                        phase: 'error',
                        currentVersion: '',
                        latestVersion: null,
                        message: 'Could not check for a new version. Try again later.',
                        canDownload: false,
                        canInstall: false,
                        canOpenRelease: true,
                      });
                    })
                    .finally(() => setUpdateBusy(false));
                }}
                onDownload={() => {
                  if (!api?.downloadUpdate) return;
                  setUpdateBusy(true);
                  void api.downloadUpdate().then(setUpdateStatus).finally(() => setUpdateBusy(false));
                }}
                onInstall={() => {
                  if (!api?.installUpdate) return;
                  setUpdateBusy(true);
                  void api.installUpdate().then(setUpdateStatus).finally(() => setUpdateBusy(false));
                }}
                onOpenRelease={() => {
                  void api?.openReleasePage();
                }}
              />
            ) : null}
          </div>
          <ToolbarButton
            onClick={() => {
              setAdvanced((current) => {
                const next = !current;
                setGraphOpen(next);
                return next;
              });
            }}
          >
            {advanced ? 'Hide advanced' : 'Show advanced'}
          </ToolbarButton>
          <ToolbarButton onClick={() => void onOpen()} disabled={!api}>
            Open
          </ToolbarButton>
          <ToolbarButton onClick={() => void onSave()} disabled={!api}>
            Save
          </ToolbarButton>
          {advanced && !localBypass && auth.session ? (
            <>
              <ToolbarButton onClick={() => void onOpenAccount()} disabled={syncing}>
                Open from account
              </ToolbarButton>
              <ToolbarButton onClick={() => void onSaveAccount()} disabled={syncing || !mesh}>
                Save to account
              </ToolbarButton>
            </>
          ) : null}
          {profile.kinematics === 'MSLA' ? (
            <ToolbarButton onClick={() => void onExportResin()} disabled={!api || !printMesh || slice.busy}>
              Export SL1
            </ToolbarButton>
          ) : (
            <ToolbarButton onClick={() => void onExportGcode()} disabled={!api || !slice.gcode || slice.busy}>
              Export G-code
            </ToolbarButton>
          )}
          {simple ? (
            <div className="relative">
              <ToolbarButton onClick={() => setMoreOpen((current) => !current)}>More</ToolbarButton>
              {moreOpen ? (
                <div className="absolute right-0 z-20 mt-1 flex min-w-36 flex-col gap-1 rounded border border-[var(--ns-line)] bg-[var(--ns-panel)] p-2">
                  <ToolbarButton onClick={() => void onExport('stl')} disabled={!api || !mesh}>
                    Export STL
                  </ToolbarButton>
                  <ToolbarButton onClick={() => void onExport('3mf')} disabled={!api || !mesh}>
                    Export 3MF
                  </ToolbarButton>
                  <ToolbarButton
                    onClick={() => {
                      setPlate(createInitialPlate());
                      setLabel('Sample plate');
                      setFileError(null);
                      setMoreOpen(false);
                    }}
                  >
                    Sample
                  </ToolbarButton>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <ToolbarButton onClick={() => void onExport('stl')} disabled={!api || !mesh}>
                Export STL
              </ToolbarButton>
              <ToolbarButton onClick={() => void onExport('3mf')} disabled={!api || !mesh}>
                Export 3MF
              </ToolbarButton>
              <ToolbarButton
                onClick={() => {
                  setPlate(createInitialPlate());
                  setLabel('Sample plate');
                  setFileError(null);
                }}
              >
                Sample
              </ToolbarButton>
            </>
          )}
        </div>
      </header>
      {advanced || projectNote ? (
      <p className="border-b border-[var(--ns-line)] px-4 py-1 text-xs text-[var(--ns-muted)]" data-project-home>
        {projectNote ??
          (localBypass
            ? projectStorageNote('disk')
            : auth.session
              ? projectStorageNote('account')
              : 'Sign in to save a project to your account. Save and Open still use this computer.')}
      </p>
      ) : null}
      {fileError ? <p className="border-b border-[var(--ns-line)] px-4 py-1 text-xs text-[var(--ns-error)]">{fileError}</p> : null}
      {!api && advanced ? (
        <p className="border-b border-[var(--ns-line)] px-4 py-1 text-xs text-[var(--ns-muted)]">
          File dialogs and sign-in run in the Electron window. Meshy still stays on this computer.
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <PrinterPanel
          library={library}
          onLibrary={(next) => {
            setLibrary(next);
            setProfileError(null);
            setJob(jobFromKinematics(activeProfile(next).kinematics));
          }}
          error={profileError}
          onInvalid={(message) => setProfileError(message || null)}
          canSlice={Boolean(mesh) && !compiling}
          slicing={slice.busy}
          sliceNote={
            simple && slice.plan
              ? [
                  plainSliceNote(job, slice.plan.layers.length),
                  profile.kinematics === 'FDM' ? slice.plan.note : '',
                  slice.error,
                ]
                  .filter((item) => item && item.length > 0)
                  .join(' ')
              : [slice.plan?.note, slice.plan ? timeNote(profile, slice.plan) : '', slice.error]
                  .filter((item) => item && item.length > 0)
                  .join(' ')
          }
          onSlice={() => void onSlice()}
          link={link}
          onLink={(next) => {
            setLink(next);
            if (
              next.host !== link.host ||
              next.port !== link.port ||
              next.protocol !== link.protocol ||
              next.apiKey !== link.apiKey ||
              next.username !== link.username ||
              next.serial !== link.serial
            ) {
              setWatching(false);
              setMonitor(disconnectedMonitor('Disconnected.', next.protocol));
              setCameraSnapshot(null);
            }
          }}
          monitor={monitor}
          watching={watching}
          onConnect={() => {
            if (!link.host.trim()) {
              setMonitor(disconnectedMonitor('Enter the printer host.', link.protocol));
              return;
            }
            setWatching(true);
          }}
          onDisconnect={() => {
            setWatching(false);
            setMonitor(disconnectedMonitor('Disconnected.', link.protocol));
            setCameraSnapshot(null);
            void api?.closePrinter();
          }}
          canSend={
            isCamKinematics(profile.kinematics)
              ? false
              : link.protocol === 'sdcp'
                ? false
                : profile.kinematics === 'MSLA'
                  ? link.protocol === 'prusalink' && Boolean(printMesh)
                  : Boolean(slice.gcode)
          }
          sending={sending}
          cameraSnapshot={cameraSnapshot}
          discovered={discovered}
          onDiscover={() => {
            if (!api?.discoverPrinters) return;
            void api.discoverPrinters(link.protocol).then(setDiscovered).catch(() => setDiscovered([]));
          }}
          onSend={() => void onSendPrint()}
          onPause={() => void onControlPrint('pause')}
          onResume={() => void onControlPrint('resume')}
          simple={simple}
          customMachine={customMachine}
          filamentSupports={filamentSupports}
          onFilamentSupports={(next) =>
            setFilamentSupports(clampFilamentSupports(next, profile.nozzleDiameterMm))
          }
          resinSupports={
            profile.kinematics === 'MSLA'
              ? {
                  settings: supportSettings,
                  plan: supportPlan,
                  pickA,
                  pickB,
                  busy: supportBusy,
                  canGenerate: Boolean(printMesh) && !compiling,
                  onSettings: onSupportSettings,
                  onGenerate: () => void onGenerateSupports(),
                  onPickA: setPickA,
                  onPickB: setPickB,
                  onManual: onManualSupport,
                }
              : undefined
          }
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-[1.15]">
            <Viewport
              volume={profile.buildVolumeMm}
              kinematics={profile.kinematics}
              mesh={mesh}
              models={viewModels}
              notices={notices}
              compiling={compiling}
              error={compileError}
              layers={slice.plan?.layers ?? null}
              layerThrough={slice.through}
              onLayerThrough={(through) => setSlice((current) => ({ ...current, through }))}
              onSelect={(id) => setPlate((current) => selectModel(current, id))}
              onMove={(id, offset) => {
                const compiled = meshes[id];
                const model = plate.models.find((item) => item.id === id);
                if (!compiled || !model) return;
                const bounds = orientedBounds(compiled.bounds, modelRotation(model), modelScale(model));
                setPlate((current) => moveModel(current, id, offset, bounds, profile.buildVolumeMm));
              }}
              onDelete={(id) => setPlate((current) => deleteModel(current, id))}
              onDuplicate={(id) => {
                const compiled = meshes[id];
                if (!compiled) return;
                setPlate((current) => duplicateModel(current, id, compiled.bounds, profile.buildVolumeMm));
              }}
              onRotate={(id) => {
                const compiled = meshes[id];
                if (!compiled) return;
                setPlate((current) => rotateModelZ(current, id, compiled.bounds, profile.buildVolumeMm));
              }}
              onScale={(id, next) => {
                const compiled = meshes[id];
                if (!compiled) return;
                setPlate((current) => scaleModel(current, id, next, compiled.bounds, profile.buildVolumeMm));
              }}
              onAdd={(kind: SampleKind) => void importSample(kind)}
              onImportFile={() => void importStlFile()}
              profile={profile}
              motionNote={!simple && slice.plan ? timeNote(profile, slice.plan) : ''}
              resinLayers={slice.resinLayers}
              previewMesh={printMesh}
              supportMesh={profile.kinematics === 'MSLA' ? supportPreview : null}
              supportPlan={profile.kinematics === 'MSLA' ? supportPlan : null}
              pickedSupportIds={[pickA, pickB].filter((id) => id.length > 0)}
              onPickSupport={profile.kinematics === 'MSLA' ? onPickSupport : undefined}
            />
            <input
              ref={fileInput}
              className="hidden"
              type="file"
              accept=".stl,model/stl"
              aria-label="STL file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                void file.arrayBuffer().then((buffer) => {
                  placeStl(file.name.replace(/\.stl$/i, ''), new Uint8Array(buffer));
                });
              }}
            />
          </div>
          <div className={`flex flex-col border-t border-[var(--ns-line)] ${graphOpen ? 'min-h-64 flex-1' : ''}`}>
            <div className="flex items-center justify-between border-b border-[var(--ns-line)] px-3 py-1">
              <p className="text-xs text-[var(--ns-muted)]">
                {graphOpen
                  ? selected?.stlBase64
                    ? `${selected.name} is an imported STL. Drag it to move it. Duplicate, rotate, and scale stay inside the build volume. Right-click to delete it.`
                    : selected
                      ? `Editing ${selected.name}. Drag to move. Duplicate, rotate, and scale stay inside the build volume.`
                      : 'Select a model on the bed to edit its nodes. Right-click empty bed to add an STL.'
                  : 'Graph is closed.'}
              </p>
              <button
                type="button"
                data-graph-toggle
                className="rounded border border-[var(--ns-line)] px-2 py-0.5 text-xs text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
                onClick={() => setGraphOpen((current) => !current)}
              >
                {graphOpen ? 'Hide graph' : 'Show graph'}
              </button>
            </div>
            {graphOpen ? (
            <div className="min-h-0 flex-1">
            <NodeCanvas
              key={selected?.id ?? 'none'}
              graph={selected && !selected.stlBase64 ? selected.graph : emptyCanvasGraph()}
              profile={profile}
              onChange={(graph) => {
                if (!selected || selected.stlBase64) return;
                setPlate((current) => updateModelGraph(current, selected.id, graph));
              }}
            />
            </div>
            ) : null}
          </div>
        </div>
        <Meshy
          profile={profile}
          client={client}
          disabled={!auth.ready}
          signedIn={designMode === 'mock' || auth.session !== null}
          hint={meshyHint(job, advanced, meshyTechnicalHint)}
          plain={simple}
          onGraph={(next) => {
            setPlate((current) => setGeneratedGraph(current, next));
            setLabel('Generated part');
            setFileError(null);
          }}
        />
      </div>
    </div>
  );
}
