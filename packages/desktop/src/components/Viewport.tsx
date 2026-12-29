import { Edges, Line, OrbitControls } from '@react-three/drei';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { antiAliasingLabel, resinLayerRoleLabel, type BuildVolumeMm, type Kinematics, type PrinterProfile } from '@nodestudio/shared';
import { heatmapLegend, meshHeatColors, type HeatmapMode } from '../geometry/heatmaps';
import type { CompiledMesh, GeometryNotice, MeshBounds } from '../geometry/mesh';
import { cadOffsetToThree, cadPositionsToThree, cadToThree, threeBedDeltaToCad } from '../geometry/view-space';
import type { PlateOffset } from '../plate/plate';
import { sampleCatalog, type SampleKind } from '../plate/samples';
import { maskPreviewRgba, rasterizeLayer } from '../slicer/layer-image';
import type { ResinLayerImage } from '../slicer/resin-slice';
import type { ResinSupport, ResinSupportPlan } from '../slicer/resin-supports';
import type { SliceLayer } from '../slicer/slice-plan';
import {
  layerBedRgb,
  layerBedStroke,
  modelToolpathColor,
  supportToolpathColor,
  windowBackground,
  type ResolvedTheme,
} from '../theme';
import { useResolvedTheme } from '../theme-dom';
import { PrintBed } from './PrintBed';

const bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export interface ViewportModel {
  id: string;
  name: string;
  mesh: CompiledMesh;
  offsetMm: PlateOffset;
  rotationZDeg: number;
  uniformScale: number;
  selected: boolean;
}

function selectionSegments(bounds: MeshBounds): Float32Array {
  const pad = 0.8;
  const min = cadToThree(bounds.min.x - pad, bounds.min.y - pad, bounds.min.z - pad);
  const max = cadToThree(bounds.max.x + pad, bounds.max.y + pad, bounds.max.z + pad);
  const x0 = Math.min(min[0], max[0]);
  const x1 = Math.max(min[0], max[0]);
  const y0 = Math.min(min[1], max[1]);
  const y1 = Math.max(min[1], max[1]);
  const z0 = Math.min(min[2], max[2]);
  const z1 = Math.max(min[2], max[2]);
  const corners = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y0, z1],
    [x0, y0, z1],
    [x0, y1, z0],
    [x1, y1, z0],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const edges = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 4],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];
  const data = new Float32Array(edges.length * 6);
  let cursor = 0;
  for (const pair of edges) {
    const start = pair[0];
    const end = pair[1];
    if (start === undefined || end === undefined) continue;
    const a = corners[start];
    const b = corners[end];
    if (!a || !b) continue;
    data[cursor++] = a[0] ?? 0;
    data[cursor++] = a[1] ?? 0;
    data[cursor++] = a[2] ?? 0;
    data[cursor++] = b[0] ?? 0;
    data[cursor++] = b[1] ?? 0;
    data[cursor++] = b[2] ?? 0;
  }
  return data;
}

function setOrbitEnabled(controls: unknown, enabled: boolean): void {
  if (controls && typeof controls === 'object' && 'enabled' in controls) {
    (controls as { enabled: boolean }).enabled = enabled;
  }
}

function bedPointFromRay(ray: THREE.Ray): THREE.Vector3 | null {
  const point = new THREE.Vector3();
  return ray.intersectPlane(bedPlane, point) ? point : null;
}

function ModelView({
  model,
  kinematics,
  faded,
  heatmap,
  profile,
  theme,
  onSelect,
  onMove,
  onOpenMenu,
  onHit,
}: {
  model: ViewportModel;
  kinematics: Kinematics;
  faded: boolean;
  heatmap: HeatmapMode;
  profile: PrinterProfile;
  theme: ResolvedTheme;
  onSelect: (id: string) => void;
  onMove: (id: string, offset: PlateOffset) => void;
  onOpenMenu: (id: string, clientX: number, clientY: number) => void;
  onHit: () => void;
}) {
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  const controls = useThree((state) => state.controls);
  const cameraRef = useRef(camera);
  const glRef = useRef(gl);
  const controlsRef = useRef(controls);
  cameraRef.current = camera;
  glRef.current = gl;
  controlsRef.current = controls;

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(cadPositionsToThree(model.mesh.positions), 3));
    geo.setIndex(new THREE.BufferAttribute(model.mesh.indices, 1));
    geo.computeVertexNormals();
    return geo;
  }, [model.mesh]);

  const outline = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(selectionSegments(model.mesh.bounds), 3));
    return geo;
  }, [model.mesh.bounds]);

  const colors = useMemo(
    () => (heatmap === 'off' ? null : meshHeatColors(model.mesh, heatmap, profile)),
    [heatmap, model.mesh, profile],
  );

  useEffect(() => {
    if (!colors) {
      geometry.deleteAttribute('color');
      return;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }, [colors, geometry]);

  useEffect(
    () => () => {
      geometry.dispose();
      outline.dispose();
    },
    [geometry, outline],
  );

  const resin = kinematics === 'MSLA';
  const selected = model.selected;
  const showHeat = colors !== null;

  const onPointerDown = (event: ThreeEvent<PointerEvent>) => {
    if (event.button === 2) {
      event.stopPropagation();
      setOrbitEnabled(controlsRef.current, false);
      const enable = () => {
        setOrbitEnabled(controlsRef.current, true);
        window.removeEventListener('pointerup', enable);
      };
      window.addEventListener('pointerup', enable);
      return;
    }
    if (event.button !== 0) return;
    event.stopPropagation();
    onHit();
    onSelect(model.id);
    if (!selected) return;
    const origin = bedPointFromRay(event.ray);
    if (!origin) return;
    const start = { ...model.offsetMm };
    const startX = event.nativeEvent.clientX;
    const startY = event.nativeEvent.clientY;
    let dragging = false;
    setOrbitEnabled(controlsRef.current, false);

    const move = (native: PointerEvent) => {
      if (!dragging && Math.hypot(native.clientX - startX, native.clientY - startY) < 4) return;
      dragging = true;
      const rect = glRef.current.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((native.clientX - rect.left) / rect.width) * 2 - 1,
        -((native.clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, cameraRef.current);
      const hit = bedPointFromRay(raycaster.ray);
      if (!hit) return;
      const delta = threeBedDeltaToCad(hit.x - origin.x, hit.z - origin.z);
      onMove(model.id, {
        x: start.x + delta.x,
        y: start.y + delta.y,
      });
    };
    const end = () => {
      setOrbitEnabled(controlsRef.current, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  return (
    <group position={cadOffsetToThree(model.offsetMm)}>
      <mesh
        geometry={geometry}
        onPointerDown={onPointerDown}
        onContextMenu={(event) => {
          event.stopPropagation();
          event.nativeEvent.preventDefault();
          onOpenMenu(model.id, event.nativeEvent.clientX, event.nativeEvent.clientY);
        }}
      >
        {showHeat ? (
          <meshBasicMaterial vertexColors toneMapped={false} />
        ) : (
          <meshStandardMaterial
            color={selected ? (resin ? '#e7fbff' : '#ffe0b8') : resin ? '#7ad7e2' : '#e39b3a'}
            emissive={selected ? (resin ? '#7ad7e2' : '#e39b3a') : '#000000'}
            emissiveIntensity={selected ? 0.45 : 0}
            roughness={resin ? 0.28 : 0.48}
            metalness={0.06}
            transparent={faded}
            opacity={faded ? 0.35 : 1}
          />
        )}
        {selected ? <Edges color={modelToolpathColor(theme)} threshold={20} /> : null}
      </mesh>
      {selected ? (
        <lineSegments geometry={outline}>
          <lineBasicMaterial color={modelToolpathColor(theme)} />
        </lineSegments>
      ) : null}
    </group>
  );
}

function SupportView({
  mesh,
  supports,
  pickedIds,
  onPick,
  onHit,
}: {
  mesh: CompiledMesh;
  supports: ResinSupport[];
  pickedIds: string[];
  onPick: (id: string) => void;
  onHit: () => void;
}) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(cadPositionsToThree(mesh.positions), 3));
    geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geo.computeVertexNormals();
    return geo;
  }, [mesh]);

  useEffect(
    () => () => {
      geometry.dispose();
    },
    [geometry],
  );

  const pickAt = (event: ThreeEvent<PointerEvent>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    onHit();
    const point = event.point;
    const cadX = point.x;
    const cadY = -point.z;
    let best: ResinSupport | null = null;
    let bestDist = Infinity;
    for (const support of supports) {
      const dist = Math.hypot(support.x - cadX, support.y - cadY);
      if (dist < bestDist) {
        best = support;
        bestDist = dist;
      }
    }
    if (best && bestDist < 4) onPick(best.id);
  };

  const picked = pickedIds.length > 0;

  return (
    <mesh geometry={geometry} onPointerDown={pickAt} data-resin-support-mesh="">
      <meshStandardMaterial
        color={picked ? '#f0d48a' : '#d7c4a3'}
        emissive={picked ? '#c4a36a' : '#000000'}
        emissiveIntensity={picked ? 0.25 : 0}
        roughness={0.42}
        metalness={0.04}
      />
    </mesh>
  );
}

function BedPicker({
  volume,
  onClear,
  onAddMenu,
}: {
  volume: BuildVolumeMm;
  onClear: () => void;
  onAddMenu: (clientX: number, clientY: number) => void;
}) {
  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, 0.02, 0]}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const startX = event.nativeEvent.clientX;
        const startY = event.nativeEvent.clientY;
        const up = (native: PointerEvent) => {
          window.removeEventListener('pointerup', up);
          if (Math.hypot(native.clientX - startX, native.clientY - startY) < 4) onClear();
        };
        window.addEventListener('pointerup', up);
      }}
      onContextMenu={(event) => {
        event.stopPropagation();
        event.nativeEvent.preventDefault();
        onAddMenu(event.nativeEvent.clientX, event.nativeEvent.clientY);
      }}
    >
      <planeGeometry args={[volume.x, volume.y]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

interface OrbitLike {
  target: { set: (x: number, y: number, z: number) => void };
  update: () => void;
}

function isOrbit(value: unknown): value is OrbitLike {
  return Boolean(value) && typeof value === 'object' && value !== null && 'target' in value && 'update' in value;
}

function CameraFrame({ volume }: { volume: BuildVolumeMm }) {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls);
  useEffect(() => {
    const span = Math.max(volume.x, volume.y);
    const targetY = Math.min(volume.z * 0.12, 24);
    camera.position.set(span * 0.2, volume.z * 0.48 + span * 0.38, -span * 0.95);
    camera.lookAt(0, targetY, 0);
    if (isOrbit(controls)) {
      controls.target.set(0, targetY, 0);
      controls.update();
    }
  }, [camera, controls, volume.x, volume.y, volume.z]);
  return null;
}

function loopSegments(layers: SliceLayer[], through: number, supports: boolean): Float32Array {
  const points: number[] = [];
  for (const layer of layers) {
    if (layer.index > through) continue;
    const loops = supports ? (layer.supportLoops ?? []) : layer.loops;
    for (const loop of loops) {
      for (let index = 1; index < loop.length; index += 1) {
        const start = loop[index - 1];
        const end = loop[index];
        if (!start || !end) continue;
        const from = cadToThree(start.x, start.y, layer.zMm);
        const to = cadToThree(end.x, end.y, layer.zMm);
        points.push(from[0], from[1], from[2], to[0], to[1], to[2]);
      }
    }
  }
  return new Float32Array(points);
}

function Toolpaths({
  layers,
  through,
  kinematics,
  theme,
}: {
  layers: SliceLayer[];
  through: number;
  kinematics: Kinematics;
  theme: ResolvedTheme;
}) {
  const positions = useMemo(() => loopSegments(layers, through, false), [layers, through]);
  const supportPositions = useMemo(() => loopSegments(layers, through, true), [layers, through]);
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geo;
  }, [positions]);
  const supportGeometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(supportPositions, 3));
    return geo;
  }, [supportPositions]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => supportGeometry.dispose(), [supportGeometry]);
  const thick = kinematics === 'CNC' || kinematics === 'LASER';
  const polylines = useMemo(() => {
    if (!thick) return [];
    const lines: Array<Array<[number, number, number]>> = [];
    for (const layer of layers) {
      if (layer.index > through) continue;
      for (const loop of layer.loops) {
        if (loop.length < 2) continue;
        lines.push(loop.map((point) => cadToThree(point.x, point.y, layer.zMm)));
      }
    }
    return lines;
  }, [layers, thick, through]);
  if (positions.length === 0 && supportPositions.length === 0) return null;
  const color = modelToolpathColor(theme, kinematics);
  if (thick) {
    return (
      <group>
        {polylines.map((points, index) => (
          <Line key={index} points={points} color={color} lineWidth={kinematics === 'LASER' ? 3 : 2} />
        ))}
      </group>
    );
  }
  return (
    <group>
      {positions.length > 0 ? (
        <lineSegments geometry={geometry}>
          <lineBasicMaterial color={color} />
        </lineSegments>
      ) : null}
      {supportPositions.length > 0 ? (
        <lineSegments geometry={supportGeometry}>
          <lineBasicMaterial color={supportToolpathColor(theme)} />
        </lineSegments>
      ) : null}
    </group>
  );
}

function LayerPreview({
  mesh,
  zMm,
  volume,
  kinematics,
  layerLabel,
  image,
  exposureTimeS,
  layer,
}: {
  mesh: CompiledMesh;
  zMm: number;
  volume: BuildVolumeMm;
  kinematics: Kinematics;
  layerLabel: string;
  image: ResinLayerImage | null;
  exposureTimeS: number | null;
  layer: SliceLayer | null;
}) {
  const theme = useResolvedTheme();
  const fill =
    kinematics === 'MSLA'
      ? { r: 122, g: 215, b: 226 }
      : kinematics === 'CNC'
        ? { r: 154, g: 212, b: 138 }
        : kinematics === 'LASER'
          ? { r: 227, g: 155, b: 138 }
          : { r: 227, g: 155, b: 58 };
  const bitmap = useMemo(() => {
    const bedColor = layerBedRgb(theme);
    if (image) {
      return {
        width: image.width,
        height: image.height,
        rgba: maskPreviewRgba(image.gray, fill, bedColor),
      };
    }
    return rasterizeLayer({
      mesh,
      zMm,
      bed: { x: volume.x, y: volume.y },
      color: fill,
      longEdge: 180,
      bedColor,
      bedStroke: layerBedStroke(theme),
    });
  }, [fill.b, fill.g, fill.r, image, mesh, theme, volume.x, volume.y, zMm]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    const pixels = new Uint8ClampedArray(bitmap.rgba);
    context.putImageData(new ImageData(pixels, bitmap.width, bitmap.height), 0, 0);
    if (kinematics === 'FDM' && layer && (layer.loops.length > 0 || (layer.supportLoops?.length ?? 0) > 0)) {
      const pad = 2;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const loop of [...layer.loops, ...(layer.supportLoops ?? [])]) {
        for (const point of loop) {
          minX = Math.min(minX, point.x);
          maxX = Math.max(maxX, point.x);
          minY = Math.min(minY, point.y);
          maxY = Math.max(maxY, point.y);
        }
      }
      if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
        minX = mesh.bounds.min.x;
        maxX = mesh.bounds.max.x;
        minY = mesh.bounds.min.y;
        maxY = mesh.bounds.max.y;
      }
      minX -= pad;
      maxX += pad;
      minY -= pad;
      maxY += pad;
      const spanX = Math.max(maxX - minX, 1);
      const spanY = Math.max(maxY - minY, 1);
      const bedX = Math.max(volume.x, 1);
      const bedY = Math.max(volume.y, 1);
      const cropX = Math.max(0, Math.floor(((minX + bedX / 2) / bedX) * bitmap.width));
      const cropY = Math.max(0, Math.floor(((bedY / 2 - maxY) / bedY) * bitmap.height));
      const cropW = Math.max(8, Math.ceil((spanX / bedX) * bitmap.width));
      const cropH = Math.max(8, Math.ceil((spanY / bedY) * bitmap.height));
      const cropped = context.getImageData(
        cropX,
        cropY,
        Math.min(cropW, bitmap.width - cropX),
        Math.min(cropH, bitmap.height - cropY),
      );
      const outW = 180;
      const outH = Math.max(8, Math.round((outW * spanY) / spanX));
      canvas.width = outW;
      canvas.height = outH;
      context.fillStyle = windowBackground(theme);
      context.fillRect(0, 0, outW, outH);
      const scratch = document.createElement('canvas');
      scratch.width = cropped.width;
      scratch.height = cropped.height;
      const scratchContext = scratch.getContext('2d');
      if (scratchContext) {
        scratchContext.putImageData(cropped, 0, 0);
        context.imageSmoothingEnabled = false;
        context.drawImage(scratch, 0, 0, outW, outH);
      }
      const paintCropped = (loop: { x: number; y: number }[], color: string, lineWidth: number) => {
        if (loop.length < 2) return;
        context.beginPath();
        loop.forEach((point, index) => {
          const px = ((point.x - minX) / spanX) * outW;
          const py = ((maxY - point.y) / spanY) * outH;
          if (index === 0) context.moveTo(px, py);
          else context.lineTo(px, py);
        });
        context.strokeStyle = color;
        context.lineWidth = lineWidth;
        context.stroke();
      };
      for (const loop of layer.loops) paintCropped(loop, modelToolpathColor(theme), 1.25);
      for (const loop of layer.supportLoops ?? []) paintCropped(loop, supportToolpathColor(theme), 1.8);
    }
  }, [
    bitmap,
    kinematics,
    layer,
    mesh.bounds.max.x,
    mesh.bounds.max.y,
    mesh.bounds.min.x,
    mesh.bounds.min.y,
    theme,
    volume.x,
    volume.y,
  ]);
  return (
    <div className="absolute bottom-4 right-3 z-10 w-48 rounded border border-[var(--ns-line)] bg-[var(--ns-panel)]/95 p-2" data-layer-preview>
      <p className="text-xs text-[var(--ns-text)]">Layer preview</p>
      <p className="mb-1 text-[10px] text-[var(--ns-muted)]" data-layer-caption>
        {layerLabel} · {zMm.toFixed(2)} mm
        {image ? ` · ${resinLayerRoleLabel(image.role)} · ${image.exposureTimeS} s · ${antiAliasingLabel(image.antiAliasing)}` : ''}
        {!image && exposureTimeS != null ? ` · ${exposureTimeS} s` : ''}
      </p>
      <canvas ref={canvasRef} className="h-auto w-full rounded-sm" aria-label="Layer preview" />
      <p className="mt-1 text-[10px] leading-snug text-[var(--ns-muted)]">
        {image
          ? `Resin layer image, including supports when they were generated. ${resinLayerRoleLabel(image.role)} exposure ${image.exposureTimeS} s. Anti-aliasing ${antiAliasingLabel(image.antiAliasing)}. Hollow shells, drain holes, and the resin lattice show in this mask when those are on.`
          : kinematics === 'FDM'
            ? 'Walls and infill of this layer. Lime is the model. Cyan is filament support.'
            : 'Filled shape of this layer on the bed.'}
      </p>
    </div>
  );
}

function formatVolume(mm3: number): string {
  const cm3 = mm3 / 1000;
  if (cm3 >= 100) return `${cm3.toFixed(0)} cm³`;
  if (cm3 >= 10) return `${cm3.toFixed(1)} cm³`;
  return `${cm3.toFixed(2)} cm³`;
}

export function Viewport({
  volume,
  kinematics,
  mesh,
  models,
  notices,
  compiling,
  error,
  layers,
  layerThrough,
  resinLayers,
  onLayerThrough,
  onSelect,
  onMove,
  onDelete,
  onDuplicate,
  onRotate,
  onScale,
  onAdd,
  onImportFile,
  profile,
  motionNote,
  previewMesh,
  supportMesh,
  supportPlan,
  pickedSupportIds,
  onPickSupport,
}: {
  volume: BuildVolumeMm;
  kinematics: Kinematics;
  profile: PrinterProfile;
  motionNote: string;
  mesh: CompiledMesh | null;
  models: ViewportModel[];
  notices: GeometryNotice[];
  compiling: boolean;
  error: string | null;
  layers: SliceLayer[] | null;
  layerThrough: number;
  resinLayers: ResinLayerImage[] | null;
  onLayerThrough: (index: number) => void;
  onSelect: (id: string | null) => void;
  onMove: (id: string, offset: PlateOffset) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRotate: (id: string) => void;
  onScale: (id: string, scale: number) => void;
  onAdd: (kind: SampleKind) => void;
  onImportFile: () => void;
  previewMesh: CompiledMesh | null;
  supportMesh?: CompiledMesh | null;
  supportPlan?: ResinSupportPlan | null;
  pickedSupportIds?: string[];
  onPickSupport?: (id: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const hitModel = useRef(false);
  const [menu, setMenu] = useState<
    { kind: 'model'; id: string; name: string; x: number; y: number } | { kind: 'add'; x: number; y: number } | null
  >(null);
  const [heatmap, setHeatmap] = useState<HeatmapMode>('off');
  const legend = heatmapLegend(heatmap, profile);
  const resin = kinematics === 'MSLA';
  const bedLabel =
    kinematics === 'MSLA'
      ? `MSLA bed ${volume.x} × ${volume.y} × ${volume.z} mm`
      : kinematics === 'CNC'
        ? `CNC work area ${volume.x} × ${volume.y} × ${volume.z} mm`
        : kinematics === 'LASER'
          ? `Laser work area ${volume.x} × ${volume.y} × ${volume.z} mm`
          : `FDM bed ${volume.x} × ${volume.y} × ${volume.z} mm`;
  const outside = notices.some((notice) => notice.code === 'outside-bed');
  const selected = models.find((model) => model.selected) ?? null;
  const faded = Boolean(layers && layers.length > 0);
  const theme = useResolvedTheme();
  const canvasBackground = windowBackground(theme);

  useEffect(() => {
    const release = () => {
      requestAnimationFrame(() => {
        hitModel.current = false;
      });
    };
    window.addEventListener('pointerup', release);
    return () => window.removeEventListener('pointerup', release);
  }, []);

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  const placeMenu = (clientX: number, clientY: number) => {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect) return { x: 8, y: 8 };
    return {
      x: Math.max(8, Math.min(clientX - rect.left, rect.width - 180)),
      y: Math.max(8, Math.min(clientY - rect.top, rect.height - 220)),
    };
  };

  const openMenu = (id: string, clientX: number, clientY: number) => {
    const rect = frame.current?.getBoundingClientRect();
    const model = models.find((item) => item.id === id);
    if (!rect || !model) return;
    onSelect(id);
    setMenu({ kind: 'model', id, name: model.name, ...placeMenu(clientX, clientY) });
  };

  const openAddMenu = (clientX: number, clientY: number) => {
    onSelect(null);
    setMenu({ kind: 'add', ...placeMenu(clientX, clientY) });
  };

  return (
    <div
      ref={frame}
      className="relative h-full min-h-0 w-full bg-[var(--ns-bg)]"
      onContextMenu={(event) => event.preventDefault()}
    >
      <Canvas
        camera={{ position: [160, 150, -180], fov: 40, near: 0.1, far: 8000 }}
        gl={{ antialias: true }}
        onPointerMissed={(event) => {
          if (hitModel.current) return;
          if (event.button === 2) {
            openAddMenu(event.clientX, event.clientY);
            return;
          }
          onSelect(null);
          setMenu(null);
        }}
      >
        <color attach="background" args={[canvasBackground]} />
        <ambientLight intensity={theme === 'light' ? 0.95 : 0.55} />
        <directionalLight position={[volume.x, volume.z, volume.y]} intensity={1.35} />
        <directionalLight position={[-volume.x * 0.4, volume.z * 0.4, -volume.y]} intensity={0.35} />
        <PrintBed volume={volume} kinematics={kinematics} theme={theme} />
        <BedPicker
          volume={volume}
          onClear={() => {
            if (hitModel.current) return;
            onSelect(null);
            setMenu(null);
          }}
          onAddMenu={openAddMenu}
        />
        {supportMesh && supportPlan && onPickSupport ? (
          <SupportView
            mesh={supportMesh}
            supports={supportPlan.supports}
            pickedIds={pickedSupportIds ?? []}
            onPick={onPickSupport}
            onHit={() => {
              hitModel.current = true;
            }}
          />
        ) : null}
        {models.map((model) => (
          <ModelView
            key={model.id}
            model={model}
            kinematics={kinematics}
            faded={faded}
            onSelect={onSelect}
            onMove={onMove}
            onOpenMenu={openMenu}
            onHit={() => {
              hitModel.current = true;
            }}
            heatmap={heatmap}
            profile={profile}
            theme={theme}
          />
        ))}
        {(kinematics === 'FDM' || kinematics === 'CNC' || kinematics === 'LASER') && layers && layers.length > 0 ? (
          <Toolpaths layers={layers} through={layerThrough} kinematics={kinematics} theme={theme} />
        ) : null}
        <OrbitControls makeDefault enableDamping minDistance={8} maxDistance={4000} />
        <CameraFrame volume={volume} />
      </Canvas>
      <div className="pointer-events-none absolute left-4 top-4 max-w-md text-sm">
        <p className="text-[var(--ns-text)]" data-bed-label>
          {bedLabel}
        </p>
        <p className="text-[var(--ns-muted)]">Z up · bed center is the origin</p>
        <p className="text-[var(--ns-lime)]" data-selected-model>
          {selected
            ? `${selected.name} selected · ${selected.rotationZDeg}° · ${selected.uniformScale}×`
            : 'Click a model to select it'}
        </p>
        {kinematics === 'FDM' && layers && layers.some((layer) => (layer.supportLoops?.length ?? 0) > 0) ? (
          <p className="text-xs" data-support-legend>
            <span className="text-[var(--ns-lime)]">Model toolpath</span>
            {' · '}
            <span className="text-[var(--ns-cyan)]">Filament supports</span>
          </p>
        ) : null}
        {selected ? (
          <div className="pointer-events-auto mt-2 flex flex-wrap items-center gap-1" data-plate-tools>
            <button
              type="button"
              data-plate-action="duplicate"
              className="rounded border border-[var(--ns-line)] bg-[var(--ns-panel)]/90 px-2 py-1 text-xs text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
              onClick={() => onDuplicate(selected.id)}
            >
              Duplicate
            </button>
            <button
              type="button"
              data-plate-action="rotate"
              className="rounded border border-[var(--ns-line)] bg-[var(--ns-panel)]/90 px-2 py-1 text-xs text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
              onClick={() => onRotate(selected.id)}
            >
              Rotate 90°
            </button>
            <label className="flex items-center gap-1 rounded border border-[var(--ns-line)] bg-[var(--ns-panel)]/90 px-2 py-1 text-xs text-[var(--ns-text)]">
              Scale
              <input
                className="w-16 rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-1 py-0.5 text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
                type="number"
                min={0.05}
                max={20}
                step={0.1}
                value={selected.uniformScale}
                aria-label="Uniform scale"
                data-plate-action="scale"
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) onScale(selected.id, next);
                }}
              />
            </label>
          </div>
        ) : null}
      </div>
      <div className="absolute left-4 top-40 z-10 flex max-w-xs flex-col gap-1" data-heatmap-controls>
        <div className="flex gap-1">
          <button
            type="button"
            data-heatmap="overhang"
            aria-pressed={heatmap === 'overhang'}
            className={`rounded border px-2 py-1 text-xs ${heatmap === 'overhang' ? 'border-[var(--ns-lime)] text-[var(--ns-lime)]' : 'border-[var(--ns-line)] bg-[var(--ns-panel)]/90 text-[var(--ns-text)]'}`}
            onClick={() => setHeatmap((current) => (current === 'overhang' ? 'off' : 'overhang'))}
          >
            Overhang
          </button>
          <button
            type="button"
            data-heatmap="walls"
            aria-pressed={heatmap === 'walls'}
            className={`rounded border px-2 py-1 text-xs ${heatmap === 'walls' ? 'border-[var(--ns-lime)] text-[var(--ns-lime)]' : 'border-[var(--ns-line)] bg-[var(--ns-panel)]/90 text-[var(--ns-text)]'}`}
            onClick={() => setHeatmap((current) => (current === 'walls' ? 'off' : 'walls'))}
          >
            Wall thickness
          </button>
        </div>
        {legend ? (
          <p className="rounded border border-[var(--ns-line)] bg-[var(--ns-panel)]/90 p-2 text-[10px] leading-snug text-[var(--ns-muted)]" data-heatmap-legend>
            {legend.detail}
          </p>
        ) : null}
        {motionNote ? (
          <p className="rounded border border-[var(--ns-line)] bg-[var(--ns-panel)]/90 p-2 text-[10px] leading-snug text-[var(--ns-text)]" data-motion-estimate>
            {motionNote}
          </p>
        ) : null}
      </div>
      <div className="absolute right-3 top-3 z-10 flex flex-col items-stretch gap-1">
        <p className="text-xs text-[var(--ns-muted)]">Add model</p>
        {sampleCatalog.map((item) => (
          <button
            key={item.kind}
            type="button"
            title={item.title}
            data-add-model={item.kind}
            className="rounded border border-[var(--ns-line)] bg-[var(--ns-panel)]/90 px-2.5 py-1 text-left text-sm text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
            onClick={() => onAdd(item.kind)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {menu?.kind === 'model' ? (
        <div
          className="absolute z-30 min-w-36 rounded border border-[var(--ns-line)] bg-[var(--ns-panel)] p-1 shadow-lg"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
          data-model-menu={menu.id}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <p className="px-2 py-1 text-xs text-[var(--ns-muted)]">{menu.name}</p>
          <button
            type="button"
            role="menuitem"
            data-model-action="duplicate"
            className="w-full rounded px-2 py-1 text-left text-sm text-[var(--ns-text)] hover:bg-[var(--ns-line)]"
            onClick={() => {
              onDuplicate(menu.id);
              setMenu(null);
            }}
          >
            Duplicate
          </button>
          <button
            type="button"
            role="menuitem"
            data-model-action="rotate"
            className="w-full rounded px-2 py-1 text-left text-sm text-[var(--ns-text)] hover:bg-[var(--ns-line)]"
            onClick={() => {
              onRotate(menu.id);
              setMenu(null);
            }}
          >
            Rotate 90°
          </button>
          <button
            type="button"
            role="menuitem"
            data-model-action="delete"
            className="w-full rounded px-2 py-1 text-left text-sm text-[var(--ns-text)] hover:bg-[var(--ns-line)]"
            onClick={() => {
              onDelete(menu.id);
              setMenu(null);
            }}
          >
            Delete
          </button>
        </div>
      ) : null}
      {menu?.kind === 'add' ? (
        <div
          className="absolute z-30 min-w-44 rounded border border-[var(--ns-line)] bg-[var(--ns-panel)] p-1 shadow-lg"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
          data-bed-menu="add"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <p className="px-2 py-1 text-xs text-[var(--ns-muted)]">Add a model</p>
          {sampleCatalog.map((item) => (
            <button
              key={item.kind}
              type="button"
              role="menuitem"
              data-bed-add={item.kind}
              className="w-full rounded px-2 py-1 text-left text-sm text-[var(--ns-text)] hover:bg-[var(--ns-line)]"
              onClick={() => {
                onAdd(item.kind);
                setMenu(null);
              }}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            data-bed-add="file"
            className="w-full rounded px-2 py-1 text-left text-sm text-[var(--ns-text)] hover:bg-[var(--ns-line)]"
            onClick={() => {
              onImportFile();
              setMenu(null);
            }}
          >
            Choose a file…
          </button>
        </div>
      ) : null}
      {layers && layers.length > 0 && mesh ? (
        <LayerPreview
          mesh={previewMesh ?? mesh}
          zMm={
            kinematics === 'CNC' || kinematics === 'LASER'
              ? Math.max(0.2, (previewMesh ?? mesh).bounds.max.z * 0.5)
              : (layers[Math.min(layerThrough, layers.length - 1)]?.zMm ?? 0)
          }
          volume={volume}
          kinematics={kinematics}
          layerLabel={`Layer ${Math.min(layerThrough + 1, layers.length)} of ${layers.length}`}
          image={resinLayers?.[Math.min(layerThrough, resinLayers.length - 1)] ?? null}
          exposureTimeS={resinLayers?.[Math.min(layerThrough, resinLayers.length - 1)]?.exposureTimeS ?? null}
          layer={layers[Math.min(layerThrough, layers.length - 1)] ?? null}
        />
      ) : null}
      {layers && layers.length > 0 ? (
        <label className="absolute bottom-16 left-4 right-4 max-w-md text-xs text-[var(--ns-lime)]">
          <span className="mb-1 block">
            Layer {Math.min(layerThrough + 1, layers.length)} / {layers.length}
          </span>
          <input
            className="w-full"
            type="range"
            min={0}
            max={Math.max(0, layers.length - 1)}
            step={1}
            value={Math.min(layerThrough, layers.length - 1)}
            aria-label={resin ? 'Resin layer' : kinematics === 'CNC' || kinematics === 'LASER' ? 'Toolpath pass' : 'G-code layer'}
            onChange={(event) => onLayerThrough(Number(event.target.value))}
          />
        </label>
      ) : null}
      <div className="pointer-events-none absolute bottom-4 left-4 right-4 text-sm">
        <p className="text-[var(--ns-text)]" data-mesh-status>
          {compiling
            ? 'Compiling mesh…'
            : error
              ? error
              : mesh
                ? `${mesh.triangleCount.toLocaleString('en-US')} triangles · ${formatVolume(mesh.volumeMm3)} · ${outside ? 'extends past the bed' : 'on the bed'}`
                : 'No solid geometry'}
        </p>
        {notices.length > 0 ? (
          <ul className="mt-1 max-h-24 overflow-hidden text-[var(--ns-muted)]">
            {notices.slice(0, 3).map((notice) => (
              <li key={`${notice.code}-${notice.nodeId ?? ''}-${notice.message}`}>{notice.message}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
