/**
 * Configuración reactiva global y preajustes atmosféricos cinematográficos.
 */

export const PRESETS = {
  golden: {
    label: 'Hora Dorada',
    sunElevation: 14.5,
    sunAzimuth: 206,
    exposure: 0.94,
    bloomStrength: 0.28,
    skyZenith: 0x091f4d,
    skyMid: 0x1e5294,
    skyHorizon: 0xf4a862,
    sunColor: 0xffcb7a,
    sunLightColor: 0xffdeb0,
    sunLightIntensity: 3.85,
    hemiSky: 0x6199de,
    hemiGround: 0x997054,
    hemiIntensity: 0.72,
    rimColor: 0xffb357,
    rimIntensity: 1.65,
    bounceColor: 0x3ea89e,
    bounceIntensity: 0.42,
    cloudLit: 0xfff3de,
    cloudMid: 0xa592a8,
    cloudShadow: 0x303d66,
    cloudSilver: 0xffd282,
    fogColor: 0xbd9484
  },
  noon: {
    label: 'Mediodía',
    sunElevation: 52,
    sunAzimuth: 212,
    exposure: 0.92,
    bloomStrength: 0.20,
    skyZenith: 0x08327a,
    skyMid: 0x206cc4,
    skyHorizon: 0xa2cef5,
    sunColor: 0xfff5de,
    sunLightColor: 0xfff8ec,
    sunLightIntensity: 4.1,
    hemiSky: 0x80bcff,
    hemiGround: 0x88a4bd,
    hemiIntensity: 0.80,
    rimColor: 0xcce8ff,
    rimIntensity: 1.05,
    bounceColor: 0x4fb5ab,
    bounceIntensity: 0.34,
    cloudLit: 0xffffff,
    cloudMid: 0x98b1cc,
    cloudShadow: 0x3b567c,
    cloudSilver: 0xfff4d6,
    fogColor: 0x95badb
  },
  sunset: {
    label: 'Atardecer',
    sunElevation: 8.5,
    sunAzimuth: 230,
    exposure: 1.04,
    bloomStrength: 0.42,
    skyZenith: 0x0d1036,
    skyMid: 0x4f2a61,
    skyHorizon: 0xf77440,
    sunColor: 0xff8d42,
    sunLightColor: 0xff9b5c,
    sunLightIntensity: 3.6,
    hemiSky: 0x624e8d,
    hemiGround: 0x994a36,
    hemiIntensity: 0.68,
    rimColor: 0xff823d,
    rimIntensity: 2.0,
    bounceColor: 0x4b7496,
    bounceIntensity: 0.38,
    cloudLit: 0xffb380,
    cloudMid: 0x873f5a,
    cloudShadow: 0x1e1940,
    cloudSilver: 0xffc06a,
    fogColor: 0xa6544e
  },
  twilight: {
    label: 'Crepúsculo',
    sunElevation: 3.2,
    sunAzimuth: 238,
    exposure: 1.15,
    bloomStrength: 0.46,
    skyZenith: 0x070a21,
    skyMid: 0x201a4a,
    skyHorizon: 0xba5e73,
    sunColor: 0xff8778,
    sunLightColor: 0xd98c96,
    sunLightIntensity: 2.7,
    hemiSky: 0x424482,
    hemiGround: 0x4d304a,
    hemiIntensity: 0.66,
    rimColor: 0xdc88ba,
    rimIntensity: 1.75,
    bounceColor: 0x3b6088,
    bounceIntensity: 0.36,
    cloudLit: 0xe89c9e,
    cloudMid: 0x4f3a63,
    cloudShadow: 0x16142e,
    cloudSilver: 0xffaa8a,
    fogColor: 0x543c5e
  }
};

export const QUALITY_TIERS = {
  low: { label: 'Baja', skySteps: 11, cloudSteps: 7 },
  medium: { label: 'Media', skySteps: 16, cloudSteps: 10 },
  high: { label: 'Alta', skySteps: 22, cloudSteps: 14 },
  ultra: { label: 'Ultra', skySteps: 30, cloudSteps: 18 }
};

export const PARAMS = {
  preset: 'golden',
  sunElevation: PRESETS.golden.sunElevation,
  sunAzimuth: PRESETS.golden.sunAzimuth,
  exposure: PRESETS.golden.exposure,
  bloomStrength: PRESETS.golden.bloomStrength,
  cloudDensity: 1.24,
  cloudCoverage: 0.56,
  cloudQuality: 'medium',
  furLength: 0.085,
  capeWind: 1.1,
  flightSpeed: 1.0,
  controlSensitivity: 1.0,
  cameraEffects: 1.0,
  volumetricRays: 1.0,
  floatingIslands: true,
  skyDragon: true,
  cameraMode: 'chase',
  audioEnabled: false
};

export function applySunDirection(targetVec, elevationDeg = PARAMS.sunElevation, azimuthDeg = PARAMS.sunAzimuth) {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  const cosEl = Math.cos(el);
  targetVec.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
  return targetVec;
}
