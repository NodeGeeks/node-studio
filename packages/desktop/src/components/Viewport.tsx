import { OrbitControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { BuildVolumeMm, Kinematics } from '@nodestudio/shared';
import type { CompiledMesh, GeometryNotice } from '../geometry/mesh';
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

function MeshView({ mesh, kinematics }: { mesh: CompiledMesh; kinematics: Kinematics }) {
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
}: {
  volume: BuildVolumeMm;
  kinematics: Kinematics;
  mesh: CompiledMesh | null;
  notices: GeometryNotice[];
  compiling: boolean;
  error: string | null;
}) {
  const resin = kinematics === 'MSLA';
  const bedLabel = resin
    ? `MSLA bed ${volume.x} × ${volume.y} × ${volume.z} mm`
    : `FDM bed ${volume.x} × ${volume.y} × ${volume.z} mm`;
  const outside = notices.some((notice) => notice.code === 'outside-bed');

  return (
    <div className="relative min-h-0 min-w-0 flex-1 bg-[#14120f]">
      <Canvas camera={{ position: [160, 150, 180], fov: 40, near: 0.1, far: 8000 }} gl={{ antialias: true }}>
        <color attach="background" args={['#14120f']} />
        <ambientLight intensity={0.55} />
        <directionalLight position={[volume.x, volume.z, volume.y]} intensity={1.35} />
        <directionalLight position={[-volume.x * 0.4, volume.z * 0.4, -volume.y]} intensity={0.35} />
        <PrintBed volume={volume} kinematics={kinematics} />
        {mesh ? <MeshView mesh={mesh} kinematics={kinematics} /> : null}
        <OrbitControls makeDefault enableDamping minDistance={8} maxDistance={4000} />
        <CameraFrame volume={volume} />
      </Canvas>
      <div className="pointer-events-none absolute left-4 top-4 max-w-md text-sm">
        <p className="text-[#f4efe6]" data-bed-label>
          {bedLabel}
        </p>
        <p className="text-[#b3a89a]">Z up · bed center is the origin</p>
      </div>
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
