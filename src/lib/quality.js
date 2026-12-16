// Picks a rendering tier for the 3D room before the canvas is created, so a low-end phone starts smooth instead of
// stuttering until the performance monitor catches up. `?quality=low|medium|high` overrides the guess.
export const QUALITY_TIERS = ['low', 'medium', 'high'];

export const QUALITY = {
  high: { dpr: 1.5, shadows: true, shadowSize: 2048, shadowEvery: 1, antialias: true, physics: true, environment: true },
  medium: { dpr: 1.25, shadows: true, shadowSize: 1024, shadowEvery: 2, antialias: true, physics: true, environment: true },
  low: { dpr: 1, shadows: false, shadowSize: 512, shadowEvery: 0, antialias: false, physics: false, environment: false },
};

function gpuName() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl');
    if (!gl) return '';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return String(name || '').toLowerCase();
  } catch {
    return '';
  }
}

export function detectQuality() {
  if (typeof window === 'undefined') return 'medium';
  const forced = new URLSearchParams(window.location.search).get('quality');
  if (QUALITY_TIERS.includes(forced)) return forced;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 4;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  const gpu = gpuName();
  const weakGpu = /swiftshader|llvmpipe|software|mali-[4t]|mali-g(31|51|52|57)|adreno \(tm\) [1-5]\d\d|adreno \(tm\) 6[01]\d|powervr|intel.*hd graphics [2-5]\d{2,3}\b|intel.*hd graphics$/.test(gpu);
  if (weakGpu || cores <= 4 || memory <= 3) return 'low';
  if (coarse || memory <= 4 || cores <= 6) return 'medium';
  return 'high';
}

export function lowerQuality(tier) {
  const index = QUALITY_TIERS.indexOf(tier);
  return QUALITY_TIERS[Math.max(0, index - 1)];
}
