import * as THREE from 'three/webgpu';
import {
  Fn,
  float,
  vec3,
  mix,
  smoothstep,
  clamp,
  dot,
  normalize,
  pow,
  sin,
  uv,
  positionViewDirection,
  normalWorld,
  frontFacing,
  select,
  mx_noise_float
} from 'three/tsl';
import { PARAMS } from './config.js';

/**
 * Capa larga (4.25 m) de terciopelo morado oscuro real con física aerodinámica
 * Verlet basada en la normal de cada vértice:
 * - 3 subpasos × 5 iteraciones de restricción
 * - Presión aerodinámica perpendicular (-drag * dot(vAir, N) * N) para ondas naturales
 * - Acoplamiento completo a turnRate, pitchRate, rollRate (toneles 360°) y speedAccel (sprint)
 * - Borde cola de golondrina/punta real con doble ribete dorado bordado y broche solar
 */
export function createPurpleCape(scene, riderSpinePivot, sunDirUniform) {
  const cols = 20;
  const rows = 36;
  const totalVerts = cols * rows;
  const topWidth = 0.58;
  const bottomWidth = 1.82;
  const capeLength = 4.25;

  // --- Cuello acolchado (mantle) y broche de brújula dorada ---
  const mantleGroup = new THREE.Group();
  mantleGroup.position.set(0, 0.505, 0.01);
  riderSpinePivot.add(mantleGroup);

  const velvetTrimMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x160529,
    roughness: 0.78,
    metalness: 0.05,
    sheen: 0.72,
    sheenRoughness: 0.46,
    sheenColor: 0x521882
  });

  const goldMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xd19f42,
    metalness: 0.92,
    roughness: 0.22,
    clearcoat: 0.45
  });

  const collarMesh = new THREE.Mesh(new THREE.TorusGeometry(0.268, 0.052, 12, 28), velvetTrimMat);
  collarMesh.rotation.x = Math.PI / 2 + 0.16;
  collarMesh.scale.set(1.08, 0.96, 1.0);
  collarMesh.position.set(0, 0.02, -0.02);
  collarMesh.castShadow = true;
  collarMesh.receiveShadow = true;
  mantleGroup.add(collarMesh);

  // Broche frontal dorado de estrella/brújula
  const clasp = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.022, 16), goldMat);
  clasp.rotation.x = Math.PI / 2;
  clasp.position.set(0, -0.01, -0.265);
  mantleGroup.add(clasp);

  const claspGem = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.026, 1),
    new THREE.MeshPhysicalNodeMaterial({ color: 0x7b2cbf, metalness: 0.1, roughness: 0.08, clearcoat: 1.0 })
  );
  claspGem.position.set(0, -0.01, -0.282);
  mantleGroup.add(claspGem);

  const claspRim = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.010, 8, 20), goldMat);
  claspRim.position.set(0, -0.01, -0.274);
  mantleGroup.add(claspRim);

  const localAnchors = [];
  for (let i = 0; i < cols; i++) {
    const u = i / (cols - 1);
    const x = (u - 0.5) * topWidth;
    const z = 0.12 + Math.cos((u - 0.5) * Math.PI) * 0.06;
    const y = 0.04 - Math.pow(Math.abs(u - 0.5) * 2.0, 2) * 0.026;
    localAnchors.push(new THREE.Vector3(x, y, z));
  }

  // --- Geometría de tela de alta resolución con borde cola de golondrina/real ---
  const positions = new Float32Array(totalVerts * 3);
  const prevPositions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = [];

  for (let j = 0; j < rows; j++) {
    const v = j / (rows - 1);
    const rowWidth = THREE.MathUtils.lerp(topWidth, bottomWidth, Math.pow(v, 0.84));
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1);
      const idx = j * cols + i;
      uvs[idx * 2 + 0] = u;
      uvs[idx * 2 + 1] = v;

      // Escote elegante doble-onda (swallowtail suave) en el extremo final
      const centerPeak = Math.sin(u * Math.PI) * 0.28;
      const tailNotch = Math.exp(-Math.pow((u - 0.5) / 0.13, 2)) * 0.16;
      const hemShape = v * (centerPeak - tailNotch);
      const x = (u - 0.5) * rowWidth;
      const y = 0.96 - v * 0.18;
      const z = 0.06 + v * capeLength + hemShape;

      positions[idx * 3 + 0] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      prevPositions[idx * 3 + 0] = x;
      prevPositions[idx * 3 + 1] = y;
      prevPositions[idx * 3 + 2] = z;
    }
  }

  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const clothGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  clothGeo.setAttribute('position', posAttr);
  clothGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  clothGeo.setIndex(indices);
  clothGeo.computeVertexNormals();

  // --- Restricciones de distancia ---
  const constraints = [];
  const addConstraint = (a, b, stiffness) => {
    const dx = positions[b * 3] - positions[a * 3];
    const dy = positions[b * 3 + 1] - positions[a * 3 + 1];
    const dz = positions[b * 3 + 2] - positions[a * 3 + 2];
    constraints.push({ a, b, rest: Math.sqrt(dx * dx + dy * dy + dz * dz), stiffness });
  };

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const id = j * cols + i;
      if (i + 1 < cols) addConstraint(id, id + 1, 1.0);
      if (j + 1 < rows) addConstraint(id, id + cols, 1.0);
      if (i + 1 < cols && j + 1 < rows) {
        addConstraint(id, id + cols + 1, 0.72);
        addConstraint(id + 1, id + cols, 0.72);
      }
      if (i + 2 < cols) addConstraint(id, id + 2, 0.16); // Pliegues ricos profundos
      if (j + 2 < rows) addConstraint(id, id + cols * 2, 0.28);
    }
  }

  // --- Material AAA de terciopelo morado imperial oscuro en TSL ---
  const clothMat = new THREE.MeshPhysicalNodeMaterial({
    roughness: 0.84,
    metalness: 0.03,
    sheen: 0.78,
    sheenRoughness: 0.42,
    sheenColor: 0x5c1c90,
    side: THREE.DoubleSide
  });

  const computeTrimMask = Fn(() => {
    const uC = uv().x;
    const vC = uv().y;
    const hemDist = float(1.0).sub(vC);
    const sideDist = mix(uC, float(1.0).sub(uC), smoothstep(0.49, 0.51, uC));
    const goldBand1 = smoothstep(0.058, 0.042, hemDist).mul(smoothstep(0.022, 0.034, hemDist));
    const goldBand2 = smoothstep(0.088, 0.078, hemDist).mul(smoothstep(0.068, 0.074, hemDist));
    const goldSide = smoothstep(0.030, 0.015, sideDist).mul(smoothstep(0.005, 0.011, sideDist));
    return clamp(goldBand1.add(goldBand2.mul(0.78)).add(goldSide.mul(0.78)), 0.0, 1.0);
  });

  clothMat.colorNode = Fn(() => {
    const uC = uv().x;
    const vC = uv().y;

    const weave = mx_noise_float(vec3(uC.mul(52.0), vC.mul(88.0), 1.5)).mul(0.09).add(0.95);
    const outerPurple = mix(vec3(0.032, 0.007, 0.074), vec3(0.084, 0.018, 0.164), smoothstep(0.0, 0.88, vC));
    const innerPlum = vec3(0.024, 0.005, 0.052);
    // El sombreado de los pliegues proviene ahora de las normales físicas reales de la malla
    const baseVelvet = select(frontFacing, outerPurple, innerPlum).mul(weave).toVar();

    // Doble ribete dorado bordado metálico en el extremo y laterales
    const diamondPattern = sin(uC.mul(64.0)).mul(sin(vC.mul(92.0))).mul(0.5).add(0.5);
    const trimMask = computeTrimMask();
    const goldCol = mix(vec3(0.56, 0.39, 0.13), vec3(0.94, 0.75, 0.28), diamondPattern);
    baseVelvet.assign(mix(baseVelvet, goldCol, trimMask.mul(0.96)));

    // Sheen contenido + translucidez amatista a contraluz
    const N = normalize(normalWorld);
    const V = normalize(positionViewDirection);
    const ndv = clamp(dot(N, V).abs(), 0.0, 1.0);
    const sheenRim = pow(float(1.0).sub(ndv), 3.0).mul(0.16);
    const backLight = pow(clamp(dot(V.negate(), sunDirUniform), 0.0, 1.0), 3.0).mul(smoothstep(0.18, 0.92, vC));
    const sssAmethyst = vec3(0.30, 0.08, 0.45).mul(backLight.mul(0.38));

    return baseVelvet.add(vec3(0.24, 0.09, 0.38).mul(sheenRim).mul(float(1.0).sub(trimMask))).add(sssAmethyst);
  })();

  clothMat.metalnessNode = Fn(() => mix(float(0.03), float(0.88), computeTrimMask()))();
  clothMat.roughnessNode = Fn(() => mix(float(0.84), float(0.24), computeTrimMask()))();

  const mesh = new THREE.Mesh(clothGeo, clothMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  // Colisionadores a lo largo del mapache, montura y todo el abdomen de la libélula
  const colliders = [
    { x: 0, y: 0.72, z: 0.08, r: 0.29 },
    { x: 0, y: 0.44, z: 0.06, r: 0.34 },
    { x: 0, y: 0.24, z: 0.36, r: 0.28 },
    { x: 0, y: 0.12, z: 1.08, r: 0.22 },
    { x: 0, y: 0.08, z: 1.90, r: 0.19 },
    { x: 0, y: 0.06, z: 2.75, r: 0.15 }
  ];

  const tmpAnchor = new THREE.Vector3();
  const tmpInvRoot = new THREE.Matrix4();
  let attached = false;
  let prevSpeed = 16.5;

  function resetToAnchors(dragonflyRoot) {
    if (!attached) {
      dragonflyRoot.add(mesh);
      attached = true;
    }
    dragonflyRoot.updateMatrixWorld(true);
    mantleGroup.updateMatrixWorld(true);
    tmpInvRoot.copy(dragonflyRoot.matrixWorld).invert();

    for (let j = 0; j < rows; j++) {
      const v = j / (rows - 1);
      const rowWidth = THREE.MathUtils.lerp(topWidth, bottomWidth, Math.pow(v, 0.84));
      for (let i = 0; i < cols; i++) {
        const u = i / (cols - 1);
        const idx = j * cols + i;
        tmpAnchor.copy(localAnchors[i]).applyMatrix4(mantleGroup.matrixWorld).applyMatrix4(tmpInvRoot);
        const centerPeak = Math.sin(u * Math.PI) * 0.28;
        const tailNotch = Math.exp(-Math.pow((u - 0.5) / 0.13, 2)) * 0.16;
        const drape = Math.sin(u * Math.PI * 6.0) * 0.095 * v;
        const x = (u - 0.5) * rowWidth;
        const y = tmpAnchor.y - v * 0.16 + Math.sin(v * Math.PI * 1.3) * 0.11 + drape;
        const z = tmpAnchor.z + v * capeLength + v * (centerPeak - tailNotch);

        positions[idx * 3 + 0] = x;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = z;
        prevPositions[idx * 3 + 0] = x;
        prevPositions[idx * 3 + 1] = y;
        prevPositions[idx * 3 + 2] = z;
      }
    }
  }

  function update(dt, elapsed, dragonflyRoot, riderRoot, flightState, wingState) {
    if (!attached) resetToAnchors(dragonflyRoot);
    const safeDt = Math.min(dt, 0.033);

    dragonflyRoot.updateMatrixWorld(true);
    mantleGroup.updateMatrixWorld(true);
    tmpInvRoot.copy(dragonflyRoot.matrixWorld).invert();

    const relSpeed = Math.max(10, flightState.speed);
    const speedNorm = THREE.MathUtils.clamp((relSpeed - 10) / 26, 0, 1.4);
    const sprintEnergy = flightState.sprintEnergy || 0;
    const windMul = PARAMS.capeWind;
    const downwash = wingState ? wingState.downwashPulse : 0;
    const turnInertX = THREE.MathUtils.clamp(-(flightState.turnRate || 0) * 7.8, -12.0, 12.0);
    const rollRate = flightState.rollRate || 0;
    const pitchInertY = THREE.MathUtils.clamp(-(flightState.pitchRate || 0) * 3.8, -5.5, 5.5);
    const speedAccel = THREE.MathUtils.clamp((relSpeed - prevSpeed) / Math.max(0.008, safeDt), -18, 28);
    prevSpeed = relSpeed;

    const subSteps = 3;
    const subDt = safeDt / subSteps;
    const dtSq = subDt * subDt;
    const damping = 0.968;
    const invSubDt = 1.0 / Math.max(0.002, subDt);

    for (let s = 0; s < subSteps; s++) {
      // Integración Verlet con presión aerodinámica real relativa a la velocidad del vértice
      for (let j = 1; j < rows; j++) {
        const v = j / (rows - 1);
        const env = Math.pow(v, 1.08);

        for (let i = 0; i < cols; i++) {
          const u = i / (cols - 1);
          const idx = j * cols + i;
          const p3 = idx * 3;

          const px = positions[p3];
          const py = positions[p3 + 1];
          const pz = positions[p3 + 2];

          const rawVx = px - prevPositions[p3];
          const rawVy = py - prevPositions[p3 + 1];
          const rawVz = pz - prevPositions[p3 + 2];

          const vx = rawVx * damping;
          const vy = rawVy * damping;
          const vz = rawVz * damping;

          // Velocidad del vértice para arrastre relativo (evita tabla rígida)
          const vClothX = rawVx * invSubDt;
          const vClothY = rawVy * invSubDt;
          const vClothZ = rawVz * invSubDt;

          prevPositions[p3] = px;
          prevPositions[p3 + 1] = py;
          prevPositions[p3 + 2] = pz;

          // Estimar normal local por diferencias finitas
          const iL = Math.max(0, i - 1);
          const iR = Math.min(cols - 1, i + 1);
          const jU = Math.max(0, j - 1);
          const jD = Math.min(rows - 1, j + 1);

          const pL = (j * cols + iL) * 3;
          const pR = (j * cols + iR) * 3;
          const pU = (jU * cols + i) * 3;
          const pD = (jD * cols + i) * 3;

          const tx = positions[pR] - positions[pL];
          const ty = positions[pR + 1] - positions[pL + 1];
          const tz = positions[pR + 2] - positions[pL + 2];
          const bx = positions[pD] - positions[pU];
          const by = positions[pD + 1] - positions[pU + 1];
          const bz = positions[pD + 2] - positions[pU + 2];

          let nx = ty * bz - tz * by;
          let ny = tz * bx - tx * bz;
          let nz = tx * by - ty * bx;
          const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1.0;
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;

          // Ondas S viajeras longitudinales + ondeo lateral del borde cola de golondrina
          const sWave = Math.sin(elapsed * (5.2 + speedNorm * 4.5) - v * 6.8) * (7.5 + sprintEnergy * 4.5) * env;
          const tipFlutter = Math.sin(elapsed * (9.5 + speedNorm * 5.0) - v * 11.2 + (u - 0.5) * 4.2) * (3.6 + sprintEnergy * 2.8) * env * env;
          const gust = Math.sin(elapsed * (6.4 + speedNorm * 5.5) - v * 8.6 + (u - 0.5) * 4.8);
          const gust2 = Math.cos(elapsed * (11.6 + speedNorm * 6.2) - v * 13.8 - u * 6.2);
          const pleat = Math.sin(u * Math.PI * 6.0 + elapsed * 2.4 - v * 2.8) * (6.2 + sprintEnergy * 4.2);
          const flapVortex = Math.sin(elapsed * 22.0 - v * 5.2) * downwash * 2.8;

          const airX = turnInertX * 0.42 + Math.sin(elapsed * 3.8 - v * 5.2 + u * 2.8) * (2.9 + sprintEnergy * 2.4) * env - vClothX * 0.35;
          const airY = (sWave * 0.55 + gust * (4.8 + sprintEnergy * 3.8) + gust2 * 2.2) * env - vClothY * 0.35;
          const airZ = (9.5 + relSpeed * 0.34 + speedAccel * 0.28) * windMul - vClothZ * 0.35;

          // Presión normal perpendicular al paño relativa al aire
          const vDotN = airX * nx + airY * ny + airZ * nz;
          const aeroScale = 0.58 + 0.42 * v;
          const pressX = nx * vDotN * aeroScale * 0.68;
          const pressY = ny * vDotN * aeroScale * 0.68;
          const pressZ = nz * vDotN * aeroScale * 0.28;

          // Inercia helicoidal y expansión centrífuga espectacular en toneles 360°
          const spiralX = -rollRate * (py - 0.85) * 4.2 * env + Math.abs(rollRate) * (u - 0.5) * 4.5 * env;
          const spiralY = rollRate * px * 4.2 * env;

          const fx = turnInertX * env + pressX + spiralX + tipFlutter * 0.42 + Math.sin(elapsed * 3.4 - v * 4.8 + u * 3.2) * 2.8 * env * windMul;
          const fy = -2.8 + 1.85 * (0.4 + 0.6 * speedNorm) + pitchInertY * env + pressY + spiralY + (sWave + tipFlutter * 0.65 + pleat + flapVortex + gust * 3.2) * windMul;
          const fz = (9.5 + relSpeed * 0.34 + speedAccel * 0.28) * windMul * (0.62 + 0.38 * v) + pressZ;

          positions[p3] = px + vx + fx * dtSq;
          positions[p3 + 1] = py + vy + fy * dtSq;
          positions[p3 + 2] = pz + vz + fz * dtSq;
        }
      }

      // 5 iteraciones de restricciones y colisión suave
      for (let iter = 0; iter < 5; iter++) {
        for (let i = 0; i < cols; i++) {
          tmpAnchor.copy(localAnchors[i]).applyMatrix4(mantleGroup.matrixWorld).applyMatrix4(tmpInvRoot);
          positions[i * 3 + 0] = tmpAnchor.x;
          positions[i * 3 + 1] = tmpAnchor.y;
          positions[i * 3 + 2] = tmpAnchor.z;
        }

        for (let k = 0; k < constraints.length; k++) {
          const con = constraints[k];
          const a3 = con.a * 3;
          const b3 = con.b * 3;
          const dx = positions[b3] - positions[a3];
          const dy = positions[b3 + 1] - positions[a3 + 1];
          const dz = positions[b3 + 2] - positions[a3 + 2];
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 1e-5) continue;

          const diff = ((dist - con.rest) / dist) * con.stiffness;
          const pinA = con.a < cols;
          const pinB = con.b < cols;

          if (pinA && !pinB) {
            positions[b3] -= dx * diff;
            positions[b3 + 1] -= dy * diff;
            positions[b3 + 2] -= dz * diff;
          } else if (!pinA && pinB) {
            positions[a3] += dx * diff;
            positions[a3 + 1] += dy * diff;
            positions[a3 + 2] += dz * diff;
          } else if (!pinA && !pinB) {
            const half = diff * 0.5;
            positions[a3] += dx * half;
            positions[a3 + 1] += dy * half;
            positions[a3 + 2] += dz * half;
            positions[b3] -= dx * half;
            positions[b3 + 1] -= dy * half;
            positions[b3 + 2] -= dz * half;
          }
        }

        // Colisiones suaves solo donde toca el cuerpo (permite ondeo libre lateral)
        for (let j = 1; j < rows; j++) {
          const v = j / (rows - 1);
          const minCenterFloorY = 0.22 - v * 0.10;
          for (let i = 0; i < cols; i++) {
            const p3 = (j * cols + i) * 3;
            let px = positions[p3];
            let py = positions[p3 + 1];
            let pz = positions[p3 + 2];

            for (let c = 0; c < colliders.length; c++) {
              const col = colliders[c];
              const dx = px - col.x;
              const dy = py - col.y;
              const dz = pz - col.z;
              const dSq = dx * dx + dy * dy + dz * dz;
              if (dSq < col.r * col.r && dSq > 1e-6) {
                const d = Math.sqrt(dSq);
                const push = col.r - d;
                px += (dx / d) * push;
                py += (dy / d) * push;
                pz += (dz / d) * push;
              }
            }
            if (Math.abs(px) < 0.35 && pz > 0.2 && pz < 3.4 && py < minCenterFloorY) {
              py = minCenterFloorY;
            }
            positions[p3] = px;
            positions[p3 + 1] = py;
            positions[p3 + 2] = pz;
          }
        }
      }
    }

    posAttr.needsUpdate = true;
    clothGeo.computeVertexNormals();
  }

  return {
    mesh,
    mantleGroup,
    resetToAnchors,
    update
  };
}
