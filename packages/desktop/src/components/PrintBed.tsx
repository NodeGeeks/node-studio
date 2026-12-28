import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { BuildVolumeMm, Kinematics } from '@nodestudio/shared';

function gridLines(width: number, depth: number, divisions: number, y: number): Float32Array {
  const points: number[] = [];
  const x0 = -width / 2;
  const x1 = width / 2;
  const z0 = -depth / 2;
  const z1 = depth / 2;
  const xSteps = Math.max(1, divisions);
  const zSteps = Math.max(1, Math.round((depth / width) * xSteps));
  for (let index = 0; index <= xSteps; index += 1) {
    const x = x0 + (width * index) / xSteps;
    points.push(x, y, z0, x, y, z1);
  }
  for (let index = 0; index <= zSteps; index += 1) {
    const z = z0 + (depth * index) / zSteps;
    points.push(x0, y, z, x1, y, z);
  }
  return new Float32Array(points);
}

function cageLines(width: number, depth: number, height: number): Float32Array {
  const x0 = -width / 2;
  const x1 = width / 2;
  const z0 = -depth / 2;
  const z1 = depth / 2;
  const corners: Array<[number, number, number]> = [
    [x0, 0, z0],
    [x1, 0, z0],
    [x1, 0, z1],
    [x0, 0, z1],
    [x0, height, z0],
    [x1, height, z0],
    [x1, height, z1],
    [x0, height, z1],
  ];
  const edges: Array<[number, number]> = [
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
  const points: number[] = [];
  for (const [start, end] of edges) {
    const a = corners[start];
    const b = corners[end];
    if (!a || !b) continue;
    points.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  }
  return new Float32Array(points);
}

function LineSet({ positions, color }: { positions: Float32Array; color: string }) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geo;
  }, [positions]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <lineSegments geometry={geometry} raycast={() => null}>
      <lineBasicMaterial color={color} />
    </lineSegments>
  );
}

export function PrintBed({ volume, kinematics }: { volume: BuildVolumeMm; kinematics: Kinematics }) {
  const minor = useMemo(
    () => gridLines(volume.x, volume.y, Math.max(2, Math.round(volume.x / 10)), 0.05),
    [volume.x, volume.y],
  );
  const major = useMemo(
    () => gridLines(volume.x, volume.y, Math.max(1, Math.round(volume.x / 50)), 0.07),
    [volume.x, volume.y],
  );
  const cage = useMemo(() => cageLines(volume.x, volume.y, volume.z), [volume.x, volume.y, volume.z]);
  const resin = kinematics === 'MSLA';
  const mill = kinematics === 'CNC';
  const laser = kinematics === 'LASER';
  const plate = resin ? '#1a333c' : mill ? '#2a3328' : laser ? '#33282a' : '#3a342c';
  const minorColor = resin ? '#2c4d58' : mill ? '#3d5340' : laser ? '#5a3d42' : '#4a4338';
  const majorColor = resin ? '#3f8b9a' : mill ? '#7aa36a' : laser ? '#d47a6a' : '#8a7350';
  const cageColor = resin ? '#6ec8d4' : mill ? '#9ad48a' : laser ? '#e39b8a' : '#c4a36a';

  return (
    <group>
      <mesh position={[0, -0.6, 0]} raycast={() => null}>
        <boxGeometry args={[volume.x, 1.2, volume.y]} />
        <meshStandardMaterial
          color={plate}
          roughness={0.92}
          metalness={0.04}
        />
      </mesh>
      <LineSet positions={minor} color={minorColor} />
      <LineSet positions={major} color={majorColor} />
      <LineSet positions={cage} color={cageColor} />
      <axesHelper args={[Math.min(36, volume.x * 0.16)]} position={[-volume.x / 2, 0.08, -volume.y / 2]} />
    </group>
  );
}
