import * as THREE from 'three/webgpu';

/**
 * Hash entero determinista y rápido en 3D con período periódico (tileable).
 */
function hash3(ix, iy, iz, seed = 0) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function hash2(ix, iy, seed = 0) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function modPos(a, period) {
  const m = a % period;
  return m < 0 ? m + period : m;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function tileableValueNoise3D(x, y, z, period, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const zf = fade(z - zi);

  const x0 = modPos(xi, period);
  const y0 = modPos(yi, period);
  const z0 = modPos(zi, period);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const z1 = (z0 + 1) % period;

  const c000 = hash3(x0, y0, z0, seed);
  const c100 = hash3(x1, y0, z0, seed);
  const c010 = hash3(x0, y1, z0, seed);
  const c110 = hash3(x1, y1, z0, seed);
  const c001 = hash3(x0, y0, z1, seed);
  const c101 = hash3(x1, y0, z1, seed);
  const c011 = hash3(x0, y1, z1, seed);
  const c111 = hash3(x1, y1, z1, seed);

  const x00 = lerp(c000, c100, xf);
  const x10 = lerp(c010, c110, xf);
  const x01 = lerp(c001, c101, xf);
  const x11 = lerp(c011, c111, xf);
  return lerp(lerp(x00, x10, yf), lerp(x01, x11, yf), zf);
}

function tileableWorley3D(x, y, z, cells, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  let minDistSq = 10.0;

  for (let dz = -1; dz <= 1; dz++) {
    const cz = modPos(zi + dz, cells);
    for (let dy = -1; dy <= 1; dy++) {
      const cy = modPos(yi + dy, cells);
      for (let dx = -1; dx <= 1; dx++) {
        const cx = modPos(xi + dx, cells);
        const fx = dx + hash3(cx, cy, cz, seed) - xf;
        const fy = dy + hash3(cx, cy, cz, seed + 17) - yf;
        const fz = dz + hash3(cx, cy, cz, seed + 41) - zf;
        const dSq = fx * fx + fy * fy + fz * fz;
        if (dSq < minDistSq) minDistSq = dSq;
      }
    }
  }
  const d = Math.min(1.0, Math.sqrt(minDistSq));
  return 1.0 - d;
}

function remap(v, min1, max1, min2, max2) {
  return min2 + ((v - min1) / (max1 - min1)) * (max2 - min2);
}

/**
 * Genera una Data3DTexture tileable (64³ RGBA) con mayor contraste de coliflores
 * para nubes volumétricas con multi-dispersión:
 * R = Perlin-Worley FBM (forma abultada de cúmulo)
 * G = Worley invertido de frecuencia media (coliflores marcados)
 * B = Worley de alta frecuencia (erosión fina de bordes)
 * A = Ruido ondulado suave para variación de siluetas
 */
export function createCloudNoise3DTexture(size = 64) {
  const data = new Uint8Array(size * size * size * 4);
  const invSize = 1.0 / size;

  let idx = 0;
  for (let z = 0; z < size; z++) {
    const uz = z * invSize;
    for (let y = 0; y < size; y++) {
      const uy = y * invSize;
      for (let x = 0; x < size; x++) {
        const ux = x * invSize;

        const p1 = tileableValueNoise3D(ux * 4, uy * 4, uz * 4, 4, 1);
        const p2 = tileableValueNoise3D(ux * 8, uy * 8, uz * 8, 8, 2);
        const p3 = tileableValueNoise3D(ux * 16, uy * 16, uz * 16, 16, 3);
        const fbm = p1 * 0.54 + p2 * 0.30 + p3 * 0.16;

        const w1 = tileableWorley3D(ux * 4, uy * 4, uz * 4, 4, 11);
        const w2 = tileableWorley3D(ux * 8, uy * 8, uz * 8, 8, 23);
        const w3 = tileableWorley3D(ux * 16, uy * 16, uz * 16, 16, 37);

        const worleyFbm = w1 * 0.60 + w2 * 0.27 + w3 * 0.13;
        let perlinWorley = remap(fbm, -(1.0 - worleyFbm) * 0.72, 0.98, 0.0, 1.0);
        perlinWorley = Math.max(0.0, Math.min(1.0, Math.pow(Math.max(0, perlinWorley), 0.92)));

        // Contraste reforzado en coliflores
        const caulRaw = w2 * 0.70 + w3 * 0.30;
        const cauliflower = Math.max(0.0, Math.min(1.0, Math.pow(caulRaw, 1.15) * 1.12));
        const erosion = Math.max(0.0, Math.min(1.0, w3 * 0.68 + p3 * 0.32));
        const wisp = Math.max(
          0.0,
          Math.min(1.0, tileableValueNoise3D(ux * 6 + 0.3, uy * 6 + 0.1, uz * 6 + 0.7, 6, 53) * 0.58 + w1 * 0.42)
        );

        data[idx++] = Math.round(perlinWorley * 255);
        data[idx++] = Math.round(cauliflower * 255);
        data[idx++] = Math.round(erosion * 255);
        data[idx++] = Math.round(wisp * 255);
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Genera una textura tileable 512×512 de mechones suaves multi-píxel para shell-fur TSL:
 * Elimina el ruido blanco de 1 px (que causaba aspecto arenoso) usando dos campos Worley
 * anisotrópicos tileables con caída suave cónica para formar mechones peinados sedosos.
 * R = altura de cada mechón/hebra (suave y cónica desde raíz a punta)
 * G = oclusión/variación orgánica por grupo grueso (24×11)
 * B = variación direccional de brillo de pelo guardián (guard-hair sheen)
 * A = máscara densa de subpelaje (undercoat)
 */
export function createFurStrandTexture(size = 512) {
  const data = new Uint8Array(size * size * 4);
  const coarseCellsU = 24;
  const coarseCellsV = 11;
  const fineCellsU = 64;
  const fineCellsV = 26;

  // Precalcular centros Worley para rendimiento instantáneo
  const sampleAnisoWorley = (u, v, cu, cv, seed, stretchV) => {
    const xi = Math.floor(u * cu);
    const yi = Math.floor(v * cv);
    const fxBase = u * cu - xi;
    const fyBase = v * cv - yi;
    let d1 = 10.0;
    let bestId = 0.5;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = modPos(yi + dy, cv);
      for (let dx = -1; dx <= 1; dx++) {
        const cx = modPos(xi + dx, cu);
        const fx = dx + hash2(cx, cy, seed) - fxBase;
        const fy = (dy + hash2(cx, cy, seed + 17) - fyBase) * stretchV;
        const d = fx * fx + fy * fy;
        if (d < d1) {
          d1 = d;
          bestId = hash2(cx, cy, seed + 37);
        }
      }
    }
    const dist = Math.min(1.0, Math.sqrt(d1));
    return { val: Math.max(0.0, 1.0 - dist), id: bestId };
  };

  let idx = 0;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    // Modulación horizontal suave (onda de peinado continua de baja frecuencia, sin jitter 1px)
    const waveOffset = Math.sin(v * Math.PI * 2.0 * 3.0) * 0.008;
    for (let x = 0; x < size; x++) {
      const u = (x / size + waveOffset + 1.0) % 1.0;

      const coarse = sampleAnisoWorley(u, v, coarseCellsU, coarseCellsV, 5, 0.72);
      const fine = sampleAnisoWorley(u, v, fineCellsU, fineCellsV, 43, 0.66);

      // Perfil cónico suave de mechón (base ancha multi-píxel que se afila limpiamente en punta)
      const lockShape = Math.pow(fine.val, 1.35);
      const coarseShape = Math.pow(coarse.val, 0.92);

      // Variación suave por mechón (sin hashing por píxel) para evitar ruido estático
      const lockHeightVar = 0.78 + fine.id * 0.22;
      const combMod = 0.88 + 0.12 * Math.sin(u * Math.PI * 2.0 * 96.0 + coarse.id * 6.283);

      const height = Math.max(0.0, Math.min(1.0, (lockShape * 0.76 + coarseShape * 0.28) * lockHeightVar * combMod));
      const clump = Math.max(0.0, Math.min(1.0, coarseShape * 0.72 + fine.val * 0.28));
      const fiberSheen = Math.max(0.0, Math.min(1.0, fine.id * 0.55 + lockShape * 0.45));
      const undercoat = Math.max(0.0, Math.min(1.0, height * 1.15 + coarseShape * 0.24 + 0.14));

      data[idx++] = Math.round(height * 255);
      data[idx++] = Math.round(clump * 255);
      data[idx++] = Math.round(fiberSheen * 255);
      data[idx++] = Math.round(undercoat * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
