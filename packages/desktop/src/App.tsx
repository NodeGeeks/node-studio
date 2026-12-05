import { useEffect, useMemo, useState } from 'react';
import type { Kinematics, NodeGraph, PrinterProfile } from '@nodestudio/shared';
import { printerProfileSchema } from '@nodestudio/shared';
import { useAuth } from './auth/use-auth';
import { AuthStatus } from './components/AuthStatus';
import { Copilot } from './components/Copilot';
import { NodeCanvas } from './components/NodeCanvas';
import { PrinterPanel } from './components/PrinterPanel';
import { Viewport } from './components/Viewport';
import { createDesignClient } from './design/client';
import { compileNodeGraph } from './geometry/compile-graph';
import { meshTo3mf, meshToStl } from './geometry/mesh-files';
import type { CompiledMesh, GeometryNotice } from './geometry/mesh';
import { bedNotices, featureNotices } from './geometry/process-rules';
import type { NodeStudioAPI } from './node-studio-api';
import { parseProject, serializeProject } from './project-file';
import { defaultProfiles } from './profiles';
import { createSampleGraph } from './sample-graph';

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

export function App() {
  const auth = useAuth();
  const [profiles, setProfiles] = useState<Record<Kinematics, PrinterProfile>>(defaultProfiles);
  const [kinematics, setKinematics] = useState<Kinematics>('FDM');
  const [graph, setGraph] = useState<NodeGraph>(() => createSampleGraph());
  const [compileGraph, setCompileGraph] = useState<NodeGraph>(graph);
  const [label, setLabel] = useState('Sample plate');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mesh, setMesh] = useState<CompiledMesh | null>(null);
  const [compileNotices, setCompileNotices] = useState<GeometryNotice[]>([]);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(true);

  const profile = profiles[kinematics];
  const api = desktopApi();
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

  const notices = useMemo(() => {
    const printerNotices = [...featureNotices(graph, profile)];
    if (mesh) printerNotices.push(...bedNotices(mesh.bounds, profile));
    return [...compileNotices, ...printerNotices];
  }, [compileNotices, graph, mesh, profile]);

  function updateProfile(next: PrinterProfile): void {
    const parsed = printerProfileSchema.safeParse(next);
    if (!parsed.success) {
      setProfileError(parsed.error.issues[0]?.message ?? 'Profile is invalid.');
      return;
    }
    setProfileError(null);
    setProfiles((current) => ({ ...current, [parsed.data.kinematics]: parsed.data }));
  }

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
      setProfiles((current) => ({ ...current, [project.printerProfile.kinematics]: project.printerProfile }));
      setKinematics(project.printerProfile.kinematics);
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
          File dialogs and Cognito sign-in run in the Electron window (`npm run dev`). The co-pilot still uses the local mock.
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <PrinterPanel
          profile={profile}
          error={profileError}
          onChange={updateProfile}
          onInvalid={setProfileError}
          onKinematics={(next) => {
            setKinematics(next);
            setProfileError(null);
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
            />
          </div>
          <div className="min-h-64 flex-1 border-t border-[#3a342c]">
            <NodeCanvas graph={graph} profile={profile} onChange={setGraph} />
          </div>
        </div>
        <Copilot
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
