export const PRESETS = {
  "pd170-ntsc": {
    id: "pd170-ntsc",
    family: "dv",
    year: 2003,
    name: "Sony DSR-PD170",
    badge: "DVCAM · NTSC",
    description: "The clean, punchy 3CCD SD documentary look: 480/60i, bottom-field-first, 4:1:1 DV.",
    standard: "NTSC",
    fieldRate: "60000/1001",
    frameRate: "30000/1001",
    width: 720,
    height: 480,
    displayWidth: 640,
    displayHeight: 480,
    sar: "8/9",
    fieldOrder: "bff",
    pixFmt: "yuv411p",
    gop: null,
    defaultAspect: "4:3",
    wideEquivalent: 43.2,
    audioDefault: "clean",
    maxGain: 18,
    wideAdapter: { id: "sony-07x", name: "Sony 0.7× wide adapter", factor: 0.7 },
    signal: {
      contrast: 1.025, brightness: -0.006, saturation: 1.045, gamma: 0.990,
      sharpen: 0.30, verticalDetail: 0.18, baseNoise: 4,
      // ~520+ TVL class envelope before DV detail; modest knee; 4:1:1 chroma bandwidth
      opticalSigma: 0.48, opticalSigmaV: 0.24, detailGainLoss: 0.28, knee: 0.06, chromaSoft: 0.55, fixedPattern: 0.10
    },
    // First-release punchy grade (Tape Forge 1.0) — optional Look model
    tone: { contrast: 1.055, brightness: -0.012, saturation: 1.08, gamma: 0.965, clip: 0.955, sharpen: 0.42, chromaShift: 1, noise: 4 },
    nativeExtension: ".mov",
    facts: ["720 × 480 anamorphic raster", "59.94 temporal fields/s", "DV 4:1:1 · 25 Mb/s", "43.2 mm equiv. at wide"]
  },
  "pd170-pal": {
    id: "pd170-pal",
    family: "dv",
    year: 2003,
    name: "Sony DSR-PD170P",
    badge: "DVCAM · PAL",
    description: "The European PD-series rendering: slightly more vertical detail at 576/50i with 4:2:0 DV chroma.",
    standard: "PAL",
    fieldRate: "50",
    frameRate: "25",
    width: 720,
    height: 576,
    displayWidth: 768,
    displayHeight: 576,
    sar: "16/15",
    fieldOrder: "bff",
    pixFmt: "yuv420p",
    gop: null,
    defaultAspect: "4:3",
    wideEquivalent: 43.2,
    audioDefault: "clean",
    maxGain: 18,
    wideAdapter: { id: "sony-07x", name: "Sony 0.7× wide adapter", factor: 0.7 },
    signal: {
      contrast: 1.025, brightness: -0.006, saturation: 1.045, gamma: 0.990,
      sharpen: 0.30, verticalDetail: 0.18, baseNoise: 4,
      opticalSigma: 0.46, opticalSigmaV: 0.22, detailGainLoss: 0.28, knee: 0.06, chromaSoft: 0.40, fixedPattern: 0.10
    },
    tone: { contrast: 1.055, brightness: -0.012, saturation: 1.08, gamma: 0.965, clip: 0.955, sharpen: 0.42, chromaShift: 1, noise: 4 },
    nativeExtension: ".mov",
    facts: ["720 × 576 anamorphic raster", "50 temporal fields/s", "DV 4:2:0 · 25 Mb/s", "43.2 mm equiv. at wide"]
  },
  "z1-ntsc": {
    id: "z1-ntsc",
    family: "hdv",
    year: 2004,
    name: "Sony HVR-Z1U",
    badge: "HDV · 60i",
    description: "First-wave prosumer HD: 1440 × 1080 anamorphic, 3CCD color and characteristic 15-frame MPEG-2 GOP stress.",
    standard: "NTSC",
    fieldRate: "60000/1001",
    frameRate: "30000/1001",
    width: 1440,
    height: 1080,
    displayWidth: 1920,
    displayHeight: 1080,
    sar: "4/3",
    fieldOrder: "tff",
    pixFmt: "yuv420p",
    gop: 15,
    defaultAspect: "16:9",
    wideEquivalent: 32.5,
    audioDefault: "clean",
    maxGain: 18,
    signal: {
      contrast: 1.015, brightness: -0.004, saturation: 1.020, gamma: 0.995,
      sharpen: 0.34, verticalDetail: 0.16, baseNoise: 6, sensorWidth: 990, measuredZ1Color: true,
      // After 990→1440 upsample: mild optical residual, detail-circuit overshoot, restrained knee
      opticalSigma: 0.32, opticalSigmaV: 0.18, detailGainLoss: 0.24, knee: 0.05, chromaSoft: 0.30, fixedPattern: 0.08, aliasRing: true
    },
    tone: { contrast: 1.045, brightness: -0.009, saturation: 1.035, gamma: 0.975, clip: 0.965, sharpen: 0.34, chromaShift: 1, noise: 3 },
    nativeExtension: ".m2t",
    facts: ["1440 × 1080 · 4:3 pixels", "59.94 temporal fields/s", "MPEG-2 4:2:0 · 25 Mb/s", "32.5 mm equiv. at wide"]
  },
  "z1-pal": {
    id: "z1-pal",
    family: "hdv",
    year: 2004,
    name: "Sony HVR-Z1E",
    badge: "HDV · 50i",
    description: "The 50 Hz Z1: 1440 × 1080 anamorphic HDV with a 12-frame MPEG-2 GOP and restrained 3CCD color.",
    standard: "PAL",
    fieldRate: "50",
    frameRate: "25",
    width: 1440,
    height: 1080,
    displayWidth: 1920,
    displayHeight: 1080,
    sar: "4/3",
    fieldOrder: "tff",
    pixFmt: "yuv420p",
    gop: 12,
    defaultAspect: "16:9",
    wideEquivalent: 32.5,
    audioDefault: "clean",
    maxGain: 18,
    signal: {
      contrast: 1.015, brightness: -0.004, saturation: 1.020, gamma: 0.995,
      sharpen: 0.34, verticalDetail: 0.16, baseNoise: 6, sensorWidth: 990, measuredZ1Color: true,
      opticalSigma: 0.32, opticalSigmaV: 0.18, detailGainLoss: 0.24, knee: 0.05, chromaSoft: 0.30, fixedPattern: 0.08, aliasRing: true
    },
    tone: { contrast: 1.045, brightness: -0.009, saturation: 1.035, gamma: 0.975, clip: 0.965, sharpen: 0.34, chromaShift: 1, noise: 3 },
    nativeExtension: ".m2t",
    facts: ["1440 × 1080 · 4:3 pixels", "50 temporal fields/s", "MPEG-2 4:2:0 · 25 Mb/s", "32.5 mm equiv. at wide"]
  },
  "trv950-ntsc": {
    id: "trv950-ntsc",
    family: "dv",
    year: 2002,
    name: "Sony DCR-TRV950",
    badge: "MiniDV · NTSC",
    description: "A smaller 3CCD Handycam rendering with softer detail, stronger edge enhancement and noisier shadows.",
    standard: "NTSC",
    fieldRate: "60000/1001",
    frameRate: "30000/1001",
    width: 720,
    height: 480,
    displayWidth: 640,
    displayHeight: 480,
    sar: "8/9",
    fieldOrder: "bff",
    pixFmt: "yuv411p",
    gop: null,
    defaultAspect: "4:3",
    wideEquivalent: 49,
    audioDefault: "internal",
    maxGain: 18,
    signal: {
      contrast: 1.035, brightness: -0.008, saturation: 1.070, gamma: 0.980,
      sharpen: 0.48, verticalDetail: 0.28, baseNoise: 8,
      // Smaller CCDs + consumer DNR/detail: softer optics, stronger edge, noisier, softer at gain
      opticalSigma: 0.72, opticalSigmaV: 0.38, detailGainLoss: 0.42, knee: 0.10, chromaSoft: 0.70, fixedPattern: 0.14
    },
    tone: { contrast: 1.07, brightness: -0.016, saturation: 1.12, gamma: 0.95, clip: 0.94, sharpen: 0.52, chromaShift: 2, noise: 7 },
    nativeExtension: ".mov",
    facts: ["720 × 480 anamorphic raster", "59.94 temporal fields/s", "DV 4:1:1 · 25 Mb/s", "49 mm equiv. at wide"]
  }
};

export function publicPresets() {
  return Object.values(PRESETS).map(({ signal, tone, nativeExtension, ...preset }) => preset);
}

export function getPreset(id) {
  const preset = PRESETS[id];
  if (!preset) throw new Error(`Unknown camera preset: ${id}`);
  return preset;
}
