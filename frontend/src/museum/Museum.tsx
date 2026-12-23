import { PerformanceMonitor } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { buildBuilding, type Building } from './building.ts';
import { hangExhibition } from './hang.ts';
import { LightmapBaker } from './lighting/LightmapBaker.ts';
import { lightFor, type RoomLight } from './lighting/presets.ts';
import { pictureLights, titleLights, type Spot } from './lighting/spots.ts';
import { doorstep, layOut, titlePlace, type Room } from './plan.ts';
import { Player } from './player/Player.tsx';
import { controls, placeAt, player } from './player/state.ts';
import { Artworks } from './scene/Artworks.tsx';
import { Fixtures } from './scene/Fixtures.tsx';
import { Floor } from './scene/Floor.tsx';
import { Guide } from './scene/Guide.tsx';
import { surfaceGeometry } from './scene/geometry.ts';
import { buildingMaterial, floorMaterial } from './scene/surfaceMaterial.ts';
import { WallText } from './scene/WallText.tsx';
import { boundsOf } from './shape.ts';
import { useMuseum, type Quality } from './store.ts';
import { drawSurfaceTextures } from './textures/procedural.ts';
import { TextureStreamer } from './textures/TextureStreamer.ts';
import type { Artwork, Exhibition } from './types.ts';

interface Light {
  baker: LightmapBaker;
  ready: boolean;
}

/** Lights the building a slice per frame, then hands over to the scene. */
function useLighting(building: Building, lamps: Spot[]): LightmapBaker | null {
  const gl = useThree((s) => s.gl);
  const light = useRef<Light | null>(null);
  const [baked, setBaked] = useState<LightmapBaker | null>(null);

  useEffect(() => {
    const baker = new LightmapBaker(gl, building.surfaces, lamps);
    light.current = { baker, ready: false };
    setBaked(null);
    return () => {
      baker.dispose();
      baker.result.dispose();
      light.current = null;
    };
  }, [gl, building, lamps]);

  useFrame(() => {
    const current = light.current;
    if (!current || current.ready) return;
    current.ready = current.baker.step();
    useMuseum.getState().set({ progress: current.baker.progress });
    if (current.ready) {
      current.baker.dispose();
      setBaked(current.baker);
    }
  }, -2);
  return baked;
}

function Interior({ building, artworks, spots, exhibition, baker }: { building: Building; artworks: Artwork[]; spots: Spot[]; exhibition: Exhibition; baker: LightmapBaker }) {
  const gl = useThree((s) => s.gl);
  const { shell, shellMaterial, floor, stone } = useMemo(() => {
    const textures = drawSurfaceTextures(gl);
    const { surfaces } = building;
    return {
      shell: surfaceGeometry(surfaces, baker.atlas, (s) => s.material !== 'floor'),
      shellMaterial: buildingMaterial(baker.result.texture, textures),
      floor: surfaceGeometry(surfaces, baker.atlas, (s) => s.material === 'floor'),
      stone: floorMaterial(baker.result.texture, textures),
    };
  }, [gl, building, baker]);
  const streamer = useMemo(() => new TextureStreamer(gl), [gl]);

  // Open the doors only once a few real frames have been drawn, so shader compilation stays hidden.
  const frames = useRef(0);
  useFrame(() => {
    if (frames.current > 8) return;
    if (++frames.current === 8) useMuseum.getState().set({ phase: 'title', progress: 1 });
  });

  return (
    <>
      <mesh geometry={shell} material={shellMaterial} frustumCulled={false} />
      <Floor geometry={floor} material={stone} />
      <Artworks artworks={artworks} streamer={streamer} />
      <Fixtures plan={building.plan} artworks={artworks} spots={spots} />
      <Guide />
      <WallText exhibition={exhibition} building={building} />
    </>
  );
}

function World({ exhibition, building, artworks, spots, lamps }: { exhibition: Exhibition; building: Building; artworks: Artwork[]; spots: Spot[]; lamps: Spot[] }) {
  const baker = useLighting(building, lamps);
  return (
    <>
      <Player building={building} artworks={artworks} />
      {baker && <Interior building={building} artworks={artworks} spots={spots} exhibition={exhibition} baker={baker} />}
    </>
  );
}

/** Development only: lets tests step frames and place the visitor from the console. */
function DevHandle() {
  const get = useThree((s) => s.get);
  useEffect(() => {
    Object.assign(window, { museum: { get, player, controls, store: useMuseum } });
  }, [get]);
  return null;
}

const STEPS: { quality: Quality; dpr: number }[] = [
  { quality: 'high', dpr: 2 },
  { quality: 'high', dpr: 1.5 },
  { quality: 'medium', dpr: 1.25 },
  { quality: 'medium', dpr: 1 },
  { quality: 'low', dpr: 0.85 },
];

export function Museum({ exhibition, onLost }: { exhibition: Exhibition; onLost: () => void }) {
  const scene = useMemo(() => {
    const plan = layOut(exhibition.plan);
    const first = plan.room(exhibition.from ?? '') ?? plan.entrance;
    placeAt(first === plan.entrance ? plan.start : doorstep(plan, first));
    const hang = hangExhibition(plan, exhibition.photos);
    const title = titlePlace(plan);
    const lit = new Set(hang.artworks.map((a) => a.roomId));
    const lightOf = (room: Room): RoomLight => {
      const light = lightFor(room);
      // Spotlights light pictures and the title. Without any, the room would be pitch dark.
      return light.sky || (title && room.id === plan.entrance.id) || lit.has(room.id) ? light : lightFor({ lighting: 'daylight', brightness: 1 });
    };
    const spots = pictureLights(plan, hang.artworks, lightOf);
    const building = buildBuilding(plan, hang.open, hang.bare, lightOf);
    const { x0, x1, z0, z1 } = boundsOf(building.rooms.map((r) => r.bounds));
    return {
      building,
      first,
      artworks: hang.artworks,
      spots,
      lamps: [...spots, ...titleLights(plan.entrance, title, lightOf(plan.entrance))],
      far: Math.max(80, Math.hypot(x1 - x0, z1 - z0) + 5),
    };
  }, [exhibition]);
  useEffect(() => useMuseum.getState().set({ roomId: scene.first.id }), [scene]);
  const phase = useMuseum((s) => s.phase);
  // Detail only ever steps down: oscillating between levels is worse than either.
  const [level, setLevel] = useState(0);
  const step = STEPS[level]!;
  useEffect(() => useMuseum.getState().set({ quality: step.quality }), [step.quality]);

  return (
    <Canvas
      dpr={Math.min(window.devicePixelRatio, step.dpr)}
      camera={{ fov: 60, near: 0.06, far: scene.far, position: player.position.toArray() }}
      gl={{ antialias: true, powerPreference: 'high-performance', stencil: false, toneMapping: THREE.NeutralToneMapping }}
      onCreated={({ gl }) => {
        gl.setClearColor('#cfccc6');
        gl.domElement.addEventListener('webglcontextlost', onLost, { once: true });
      }}
    >
      {import.meta.env.DEV && <DevHandle />}
      <World exhibition={exhibition} building={scene.building} artworks={scene.artworks} spots={scene.spots} lamps={scene.lamps} />
      {phase === 'exploring' && (
        <PerformanceMonitor
          ms={400}
          iterations={6}
          bounds={() => [46, 500]}
          onDecline={() => document.visibilityState === 'visible' && setLevel((l) => Math.min(STEPS.length - 1, l + 1))}
        />
      )}
    </Canvas>
  );
}
