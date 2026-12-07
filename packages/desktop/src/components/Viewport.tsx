import { OrbitControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { BuildVolumeMm, Kinematics } from '@nodestudio/shared';
import type { CompiledMesh, GeometryNotice } from '../geometry/mesh';
import type { SliceLayer } from '../slicer/slice-plan';
import { PrintBed } from './PrintBed';

function toThreePositions(positions: Float32Array): Float32Array {
  const out = new Float32Array(positions.length);
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index] ?? 0;
    const y = positions[index + 1] ?? 0;
    const z = positions[index + 2] ?? 0;
    out[index] = x;
    out[index + 1] = z;
    out[index + 2] = y;
  }
  return out;
}

function MeshView({ mesh, kinematics, faded }: { mesh: CompiledMesh; kinematics: Kinematics; faded: boolean }) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(toThreePositions(mesh.positions), 3));
    geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geo.computeVertexNormals();
    return geo;
  }, [mesh]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  const resin = kinematics === 'MSLA';
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial
        color={resin ? '#7ad7e2' : '#e39b3a'}
        roughness={resin ? 0.28 : 0.48}
        metalness={0.06}
        transparent={faded}
        opacity={faded ? 0.35 : 1}
      />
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
    camera.position.set(span * 0.2, volume.z * 0.48 + span * 0.38, span * 0.95);
    camera.lookAt(0, targetY, 0);
    if (isOrbit(controls)) {
      controls.target.set(0, targetY, 0);
      controls.update();
    }
  }, [camera, controls, volume.x, volume.y, volume.z]);
  return null;
}

function Toolpaths({ layers, through }: { layers: SliceLayer[]; through: number }) {
  const positions = useMemo(() => {
    const points: number[] = [];
    for (const layer of layers) {
      if (layer.index > through) continue;
      for (const loop of layer.loops) {
        for (let index = 1; index < loop.length; index += 1) {
          const start = loop[index - 1];
          const end = loop[index];
          if (!start || !end) continue;
          points.push(start.x, layer.zMm, start.y, end.x, layer.zMm, end.y);
        }
      }
    }
    return new Float32Array(points);
  }, [layers, through]);
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geo;
  }, [positions]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (positions.length === 0) return null;
  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color="#d6ff4a" />
    </lineSegments>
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
  notices,
  compiling,
  error,
  layers,
  layerThrough,
  onLayerThrough,
}: {
  volume: BuildVolumeMm;
  kinematics: Kinematics;
  mesh: CompiledMesh | null;
  notices: GeometryNotice[];
  compiling: boolean;
  error: string | null;
  layers: SliceLayer[] | null;
  layerThrough: number;
  onLayerThrough: (index: number) => void;
}) {
  const resin = kinematics === 'MSLA';
  const bedLabel = resin
    ? `MSLA bed ${volume.x} × ${volume.y} × ${volume.z} mm`
    : `FDM bed ${volume.x} × ${volume.y} × ${volume.z} mm`;
  const outside = notices.some((notice) => notice.code === 'outside-bed');

  return (
    <div className="relative h-full min-h-0 w-full bg-[#14120f]">
      <Canvas camera={{ position: [160, 150, 180], fov: 40, near: 0.1, far: 8000 }} gl={{ antialias: true }}>
        <color attach="background" args={['#14120f']} />
        <ambientLight intensity={0.55} />
        <directionalLight position={[volume.x, volume.z, volume.y]} intensity={1.35} />
        <directionalLight position={[-volume.x * 0.4, volume.z * 0.4, -volume.y]} intensity={0.35} />
        <PrintBed volume={volume} kinematics={kinematics} />
        {mesh ? <MeshView mesh={mesh} kinematics={kinematics} faded={Boolean(layers && layers.length > 0)} /> : null}
        {layers && layers.length > 0 ? <Toolpaths layers={layers} through={layerThrough} /> : null}
        <OrbitControls makeDefault enableDamping minDistance={8} maxDistance={4000} />
        <CameraFrame volume={volume} />
      </Canvas>
      <div className="pointer-events-none absolute left-4 top-4 max-w-md text-sm">
        <p className="text-[#f4efe6]" data-bed-label>
          {bedLabel}
        </p>
        <p className="text-[#b3a89a]">Z up · bed center is the origin</p>
      </div>
      {layers && layers.length > 0 ? (
        <label className="absolute bottom-16 left-4 right-4 max-w-md text-xs text-[#d6ff4a]">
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
            aria-label="G-code layer"
            onChange={(event) => onLayerThrough(Number(event.target.value))}
          />
        </label>
      ) : null}
      <div className="pointer-events-none absolute bottom-4 left-4 right-4 text-sm">
        <p className="text-[#f4efe6]" data-mesh-status>
          {compiling
            ? 'Compiling mesh…'
            : error
              ? error
              : mesh
                ? `${mesh.triangleCount.toLocaleString('en-US')} triangles · ${formatVolume(mesh.volumeMm3)} · ${outside ? 'extends past the bed' : 'on the bed'}`
                : 'No solid geometry'}
        </p>
        {notices.length > 0 ? (
          <ul className="mt-1 max-h-24 overflow-hidden text-[#b3a89a]">
            {notices.slice(0, 3).map((notice) => (
              <li key={`${notice.code}-${notice.nodeId ?? ''}-${notice.message}`}>{notice.message}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
