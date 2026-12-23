import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useMuseum } from '../store.ts';

const UP = new THREE.Vector3(0, 1, 0);
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/** The polished floor. Mirrors the room at reduced size once per frame, then blurs it in the shader. */
export function Floor({ geometry, material }: { geometry: THREE.BufferGeometry; material: THREE.ShaderMaterial }) {
  const mesh = useRef<THREE.Mesh>(null);
  const quality = useMuseum((s) => s.quality);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const mirror = useMemo(() => new THREE.PerspectiveCamera(), []);

  const target = useMemo(() => {
    const factor = quality === 'high' ? 0.5 : 0.33;
    const width = Math.max(64, Math.round(size.width * dpr * factor));
    const height = Math.max(64, Math.round(size.height * dpr * factor));
    const t = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    });
    t.depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
    return t;
  }, [size.width, size.height, dpr, quality]);
  useEffect(() => () => target.dispose(), [target]);

  useFrame(({ gl, scene, camera }) => {
    const u = material.uniforms;
    const on = quality !== 'low';
    u.uReflect!.value = on ? 1 : 0;
    if (!on || !mesh.current) return;

    const main = camera as THREE.PerspectiveCamera;
    main.updateMatrixWorld();
    const forward = main.getWorldDirection(new THREE.Vector3());
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(main.quaternion).reflect(UP);
    mirror.position.set(main.position.x, -main.position.y, main.position.z);
    mirror.up.copy(up);
    mirror.lookAt(mirror.position.x + forward.x, mirror.position.y - forward.y, mirror.position.z + forward.z);
    mirror.near = main.near;
    mirror.far = main.far;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(main.projectionMatrix);
    mirror.projectionMatrixInverse.copy(main.projectionMatrixInverse);

    (u.uMirror!.value as THREE.Matrix4).copy(BIAS).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    u.uReflection!.value = target.texture;
    u.uReflectionDepth!.value = target.depthTexture;
    (u.uReflectionSize!.value as THREE.Vector2).set(target.width, target.height);
    (u.uClip!.value as THREE.Vector2).set(main.near, main.far);

    mesh.current.visible = false;
    // Only slivers along the skirting ever see the background; keep them as dark as the shadow gap.
    const background = gl.getClearColor(new THREE.Color());
    gl.setClearColor(0x2a2927);
    gl.setRenderTarget(target);
    gl.clear();
    gl.render(scene, mirror);
    gl.setRenderTarget(null);
    gl.setClearColor(background);
    mesh.current.visible = true;
  }, -1);

  return <mesh ref={mesh} geometry={geometry} material={material} frustumCulled={false} />;
}
