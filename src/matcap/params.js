// Responsibility: the numbers that describe how a MatCap is generated, and how they are packed
// for the GPU. Pure functions, no WebGPU and no DOM, so they can be tested in Node.

export const DEFAULT_PARAMS = {
  blur: 0.0,              // 0..1, how far down the source's mip chain the image is read
  lightAzimuth: -35.0,    // degrees, 0 = from the viewer, negative = from the left
  lightElevation: 40.0,   // degrees, 0 = from the side, 90 = from above
  kd: 0.8,                // diffuse reflectance
  ks: 0.4,                // specular reflectance
  shininess: 40.0,        // Phong exponent
  La: 0.2,                // ambient radiance
  Le: 1.0,                // emitted radiance of the light
};

// What the panel builds its sliders from. Same names as the Phong sliders of worksheet 4/5.
export const PARAM_SPECS = [
  { key: 'blur', label: 'Blur', min: 0, max: 1, step: 0.01 },
  { key: 'lightAzimuth', label: 'Light azimuth (°)', min: -180, max: 180, step: 1 },
  { key: 'lightElevation', label: 'Light elevation (°)', min: -90, max: 90, step: 1 },
  { key: 'kd', label: 'kd (diffuse)', min: 0, max: 1.5, step: 0.01 },
  { key: 'ks', label: 'ks (specular)', min: 0, max: 1.5, step: 0.01 },
  { key: 'shininess', label: 'Shininess', min: 1, max: 200, step: 1 },
  { key: 'La', label: 'La (ambient)', min: 0, max: 1, step: 0.01 },
  { key: 'Le', label: 'Le (light)', min: 0, max: 2, step: 0.01 },
];

const RADIANS = Math.PI / 180;

// Unit vector towards the light in VIEW space (x right, y up, z towards the viewer).
// azimuth 0 / elevation 0 is a light right behind the viewer's head.
export function lightDirection(azimuthDegrees, elevationDegrees) {
  const azimuth = azimuthDegrees * RADIANS;
  const elevation = elevationDegrees * RADIANS;
  return [
    Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation),
    Math.cos(elevation) * Math.cos(azimuth),
  ];
}

// The 12 floats (48 bytes) of `struct Params` in matcapGenerate.wgsl, in that order:
//   0-3 light (xyz, w unused) | 4 kd | 5 ks | 6 shininess | 7 La | 8 Le | 9 lod | 10-11 padding
// `mipCount` is the number of mip levels of the source texture: blur 1 reads the last (1x1) level.
export function packParams(params, mipCount) {
  const p = { ...DEFAULT_PARAMS, ...params };
  const [lx, ly, lz] = lightDirection(p.lightAzimuth, p.lightElevation);
  const blur = Math.min(Math.max(p.blur, 0), 1);
  return Float32Array.from([
    lx, ly, lz, 0,
    p.kd, p.ks, Math.max(p.shininess, 1), p.La,
    p.Le, blur * Math.max(mipCount - 1, 0), 0, 0,
  ]);
}
