import path from "node:path";
import { getPreset } from "./presets.mjs";

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value)));

export function parseRate(rate = "0/1") {
  const [numerator, denominator = 1] = String(rate).split("/").map(Number);
  return denominator ? numerator / denominator : 0;
}

export function isHdrProbe(probe) {
  const video = probe?.streams?.find((stream) => stream.codec_type === "video") || {};
  return ["smpte2084", "arib-std-b67"].includes(video.color_transfer) ||
    video.side_data_list?.some((entry) => String(entry.side_data_type).toLowerCase().includes("dolby vision"));
}

export function isAppleLogProbe(probe) {
  const video = probe?.streams?.find((stream) => stream.codec_type === "video") || {};
  const metadata = JSON.stringify({ ...probe?.format?.tags, ...video.tags }).toLowerCase();
  return metadata.includes("apple log") || metadata.includes("applelog");
}

function videoStream(probe) {
  return probe?.streams?.find((stream) => stream.codec_type === "video") || {};
}

function usesNtscIntegerConform(preset, probe) {
  if (preset.standard !== "NTSC") return false;
  const fps = parseRate(videoStream(probe).avg_frame_rate || videoStream(probe).r_frame_rate);
  const integerRate = Math.round(fps);
  return Math.abs(fps - integerRate) < 0.01 && integerRate >= 30 && integerRate % 30 === 0;
}

function sourceColorFilters(probe) {
  if (isHdrProbe(probe)) {
    return [
      "zscale=t=linear:npl=100",
      "format=gbrpf32le",
      "tonemap=tonemap=hable:desat=0",
      "zscale=p=bt709:t=bt709:m=bt709:r=tv:d=error_diffusion",
      "format=yuv444p10le"
    ];
  }

  const video = videoStream(probe);
  const spaces = new Set(["bt709", "fcc", "bt470bg", "smpte170m", "smpte240m", "ycgco", "gbr", "bt2020nc", "bt2020ncl"]);
  const primaries = new Set(["bt709", "bt470m", "bt470bg", "smpte170m", "smpte240m", "film", "smpte428", "smpte431", "smpte432", "bt2020", "jedec-p22"]);
  const transfers = new Set(["bt709", "bt470m", "bt470bg", "smpte170m", "smpte240m", "linear", "iec61966-2-1", "iec61966-2-4", "bt2020-10", "bt2020-12"]);
  const inputSpace = spaces.has(video.color_space) ? video.color_space : null;
  const inputPrimaries = primaries.has(video.color_primaries) ? video.color_primaries : null;
  const inputTransfer = transfers.has(video.color_transfer) ? video.color_transfer : null;
  const inputRange = ["pc", "jpeg"].includes(video.color_range) ? "pc" : "tv";
  const settings = [
    "all=bt709",
    "iall=bt709",
    `irange=${inputRange}`,
    "range=tv",
    "format=yuv444p10",
    "dither=fsb"
  ];
  if (inputSpace) settings.push(`ispace=${inputSpace}`);
  if (inputPrimaries) settings.push(`iprimaries=${inputPrimaries}`);
  if (inputTransfer) settings.push(`itrc=${inputTransfer}`);
  return [`colorspace=${settings.join(":")}`];
}

function targetColor(preset) {
  if (preset.family === "hdv") {
    return { all: "bt709", primaries: "bt709", transfer: "bt709", matrix: "bt709" };
  }
  if (preset.standard === "PAL") {
    return { all: "bt601-6-625", primaries: "bt470bg", transfer: "smpte170m", matrix: "bt470bg" };
  }
  return { all: "smpte170m", primaries: "smpte170m", transfer: "smpte170m", matrix: "smpte170m" };
}

function targetColorFilters(preset) {
  const color = targetColor(preset);
  return [
    `colorspace=all=${color.all}:range=tv:format=yuv444p10:dither=fsb`,
    `setparams=range=limited:color_primaries=${color.primaries}:color_trc=${color.transfer}:colorspace=${color.matrix}`
  ];
}

function colorOutputArgs(preset) {
  const color = targetColor(preset);
  return [
    "-color_range", "tv",
    "-color_primaries", color.primaries,
    "-color_trc", color.transfer,
    "-colorspace", color.matrix
  ];
}

function dimensionsForAspect(preset, aspect) {
  if (preset.family === "hdv" || aspect === "16:9") {
    const height = preset.height;
    return { displayWidth: Math.round(height * 16 / 9), displayHeight: height, sar: preset.family === "hdv" ? "4/3" : preset.standard === "PAL" ? "64/45" : "32/27" };
  }
  return { displayWidth: preset.displayWidth, displayHeight: preset.displayHeight, sar: preset.sar };
}

function probeAspect(probe) {
  const video = probe?.streams?.find((stream) => stream.codec_type === "video") || {};
  let width = Number(video.width || 16);
  let height = Number(video.height || 9);
  const rotation = Number(video.tags?.rotate || video.side_data_list?.find((entry) => entry.rotation !== undefined)?.rotation || 0);
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  return width > 0 && height > 0 ? width / height : 16 / 9;
}

/**
 * First-release geometry: simple FOV crop (no zoom/adapter), direct raster scale
 * (no Z1 sensor limit or SD 16:9 electronic crop).
 */
function fitFiltersV1(preset, options, probe) {
  const aspect = preset.family === "hdv" ? "16:9" : options.aspect === "16:9" ? "16:9" : "4:3";
  const fit = options.fit === "letterbox" ? "letterbox" : "crop";
  const { displayWidth, displayHeight, sar } = dimensionsForAspect(preset, aspect);
  const filters = [];
  if (options.lensMatch !== false && preset.wideEquivalent) {
    const sourceFocal = clamp(options.sourceFocal ?? 26, 20, 40);
    const focalRatio = Math.min(1, sourceFocal / preset.wideEquivalent);
    const sourceRatio = probeAspect(probe);
    const targetRatio = displayWidth / displayHeight;
    const framingRatio = fit === "crop" ? Math.min(1, targetRatio / sourceRatio) : 1;
    const additionalCrop = clamp(focalRatio / framingRatio, 0.35, 1);
    if (additionalCrop < 0.995) {
      filters.push(`crop=iw*${additionalCrop.toFixed(5)}:ih*${additionalCrop.toFixed(5)}`);
    }
  }
  const scale = `scale=w=${displayWidth}:h=${displayHeight}:force_original_aspect_ratio=${fit === "crop" ? "increase" : "decrease"}:flags=lanczos`;
  const frame = fit === "crop"
    ? `crop=${displayWidth}:${displayHeight}`
    : `pad=${displayWidth}:${displayHeight}:(ow-iw)/2:(oh-ih)/2:color=black`;
  return [...filters, scale, frame, `scale=${preset.width}:${preset.height}:flags=bicubic`, `setsar=${sar}`];
}

function fitFiltersStudio(preset, options, probe) {
  const aspect = preset.family === "hdv" ? "16:9" : options.aspect === "16:9" ? "16:9" : "4:3";
  const fit = options.fit === "letterbox" ? "letterbox" : "crop";
  const { displayWidth, displayHeight, sar } = dimensionsForAspect(preset, aspect);
  const filters = [];
  if (options.lensMatch !== false && preset.wideEquivalent) {
    const sourceFocal = clamp(options.sourceFocal ?? 26, 20, 40);
    const adapterFactor = options.wideAdapter === true && preset.wideAdapter ? preset.wideAdapter.factor : 1;
    const cameraZoom = clamp(options.cameraZoom ?? 1, 1, 4);
    const targetFocal = preset.wideEquivalent * adapterFactor * cameraZoom;
    const focalRatio = Math.min(1, sourceFocal / targetFocal);
    const sourceRatio = probeAspect(probe);
    const targetRatio = displayWidth / displayHeight;
    const framingRatio = fit === "crop" ? Math.min(1, targetRatio / sourceRatio) : 1;
    const additionalCrop = clamp(focalRatio / framingRatio, 0.08, 1);
    if (additionalCrop < 0.995) {
      filters.push(`crop=iw*${additionalCrop.toFixed(5)}:ih*${additionalCrop.toFixed(5)}`);
    }
  }
  const scale = `scale=w=${displayWidth}:h=${displayHeight}:force_original_aspect_ratio=${fit === "crop" ? "increase" : "decrease"}:flags=lanczos`;
  const frame = fit === "crop"
    ? `crop=${displayWidth}:${displayHeight}`
    : `pad=${displayWidth}:${displayHeight}:(ow-iw)/2:(oh-ih)/2:color=black`;
  const sensorFilters = preset.signal.sensorWidth
    ? [`scale=${preset.signal.sensorWidth}:${preset.height}:flags=bilinear`, `scale=${preset.width}:${preset.height}:flags=bicubic`]
    : aspect === "16:9"
      ? [`scale=${preset.width}:${Math.round(preset.height * 0.75)}:flags=bicubic`, `scale=${preset.width}:${preset.height}:flags=bicubic`]
      : [`scale=${preset.width}:${preset.height}:flags=bicubic`];
  return [...filters, scale, frame, ...sensorFilters, `setsar=${sar}`];
}

function fitFilters(preset, options, probe) {
  return isPureV1Look(options)
    ? fitFiltersV1(preset, options, probe)
    : fitFiltersStudio(preset, options, probe);
}

/** Original 1.0 color entry: setrange only (plus simple HDR tonemap when needed). */
function sourceColorFiltersV1(probe) {
  if (isHdrProbe(probe)) {
    return [
      "zscale=t=linear:npl=100",
      "format=gbrpf32le",
      "tonemap=tonemap=hable:desat=0",
      "zscale=p=bt709:t=bt709:m=bt709:r=tv",
      "format=yuv444p"
    ];
  }
  return ["setrange=limited"];
}

/** Soft optical / OLPF envelope at the camera raster so 4K sources do not remain over-sharp. */
function opticalEnvelopeFilters(preset, character) {
  const t = preset.signal;
  const sigma = (t.opticalSigma || 0) * character;
  const sigmaV = (t.opticalSigmaV || sigma * 0.5) * character;
  if (sigma < 0.05 && sigmaV < 0.05) return [];
  return [`gblur=sigma=${Math.max(0.01, sigma).toFixed(3)}:sigmaV=${Math.max(0.01, sigmaV).toFixed(3)}:steps=1`];
}

/**
 * Period video knee: compress upper midtones slightly so highlights sit like camera video,
 * not iPhone SDR that still holds too much high-end local contrast.
 */
function kneeFilter(preset, character) {
  const knee = (preset.signal.knee || 0) * character;
  if (knee < 0.01) return [];
  const p65 = (0.65 - knee * 0.04).toFixed(4);
  const p85 = (0.85 - knee * 0.14).toFixed(4);
  const p95 = (0.95 - knee * 0.08).toFixed(4);
  return [`curves=all='0/0 0.45/0.45 0.65/${p65} 0.85/${p85} 0.95/${p95} 1/1'`];
}

/**
 * Detail circuit after the optical lowpass: gain softens fine enhancement (DNR-ish),
 * Z1 gets a mild overshoot ring from the pixel-shift/detail path.
 */
function detailFilters(preset, character, gainDb) {
  const t = preset.signal;
  const gainSoft = 1 - (gainDb / 18) * (t.detailGainLoss ?? 0.3);
  const h = t.sharpen * character * gainSoft;
  const v = t.verticalDetail * character * 0.35 * gainSoft;
  const filters = [];
  if (h > 0.01) filters.push(`unsharp=5:3:${h.toFixed(3)}:3:3:0`);
  if (v > 0.01) filters.push(`unsharp=3:5:${v.toFixed(3)}:3:3:0`);
  if (t.aliasRing && character > 0) {
    const ring = (0.12 * character * gainSoft).toFixed(3);
    filters.push(`unsharp=3:3:${ring}:3:3:0`);
  }
  return filters;
}

/** Temporal + fixed-pattern electronic noise; gain scales voltage by 10^(dB/20). */
function noiseFilters(preset, options, gainDb) {
  const t = preset.signal;
  const character = clamp(options.character ?? 100, 0, 100) / 100;
  const noiseCalibration = clamp(options.grain ?? 50, 0, 100) / 50;
  const gainAmplitude = 10 ** (gainDb / 20);
  const noise = Math.min(36, Math.round(t.baseNoise * noiseCalibration * gainAmplitude * Math.max(0.15, character)));
  if (noise <= 0) return [];
  const chroma = Math.max(1, Math.round(noise * 0.55));
  const filters = [
    `noise=c0s=${noise}:c0f=t+u:c1s=${chroma}:c1f=t:c2s=${chroma}:c2f=t`
  ];
  const fixed = Math.round(noise * (t.fixedPattern ?? 0.1));
  if (fixed > 0) filters.push(`noise=c0s=${fixed}:c0f=u:c1s=${Math.max(1, Math.round(fixed * 0.4))}:c1f=u:c2s=${Math.max(1, Math.round(fixed * 0.4))}:c2f=u`);
  // Mild spatial correlation so noise is not pure single-pixel grain (CCD-ish clusters at gain).
  if (noise >= 8) filters.push("avgblur=sizeX=2:sizeY=1:planes=1");
  return filters;
}

/**
 * Pre-subsample chroma bandwidth limit. Real DV 4:1:1 and SD 4:2:0 paths do not keep
 * full-bandwidth chroma from a 4:4:4 working signal; hard format= alone aliases.
 */
function chromaBandwidthFilters(preset, character) {
  const soft = (preset.signal.chromaSoft || 0) * character;
  if (soft < 0.05) return [];
  // smartblur: soften chroma (cr/cs) without touching luma strength (ls=0).
  const cr = Math.min(2.5, 0.6 + soft).toFixed(2);
  const cs = (-0.35 - soft * 0.35).toFixed(3);
  return [`smartblur=lr=1:ls=0:lt=0:cr=${cr}:cs=${cs}:ct=16`];
}

export function normalizeLookMode(value) {
  const look = String(value || "studio").toLowerCase();
  if (["pure-v1", "pure_v1", "v1-pure", "v1pure", "pure"].includes(look)) return "pure-v1";
  if (["v1", "classic", "1.0"].includes(look)) return "v1";
  return "studio";
}

export function isPureV1Look(options = {}) {
  return normalizeLookMode(options.lookMode || options.look) === "pure-v1";
}

export function isV1Look(options = {}) {
  const mode = normalizeLookMode(options.lookMode || options.look);
  return mode === "v1" || mode === "pure-v1";
}

/**
 * First-release (1.0) camera grade: punchier eq, hard highlight clip, single unsharp,
 * mild chromashift, simple grain. Used by V1 classic (grade only) and Pure V1 (full path).
 */
function toneFiltersV1(preset, options) {
  const character = clamp(options.character ?? 70, 0, 100) / 100;
  const grain = clamp(options.grain ?? 35, 0, 100) / 100;
  const t = preset.tone || {
    contrast: 1.05, brightness: -0.01, saturation: 1.06, gamma: 0.97,
    clip: 0.95, sharpen: 0.4, chromaShift: 1, noise: 4
  };
  const mix = (neutral, target) => neutral + (target - neutral) * character;
  const filters = [
    `eq=contrast=${mix(1, t.contrast).toFixed(4)}:brightness=${mix(0, t.brightness).toFixed(4)}:saturation=${mix(1, t.saturation).toFixed(4)}:gamma=${mix(1, t.gamma).toFixed(4)}`,
    `colorlevels=rimax=${mix(1, t.clip).toFixed(4)}:gimax=${mix(1, t.clip).toFixed(4)}:bimax=${mix(1, t.clip).toFixed(4)}`,
    `unsharp=5:5:${(t.sharpen * character).toFixed(3)}:3:3:0`
  ];
  const shift = Math.round(t.chromaShift * character);
  if (shift > 0) filters.push(`chromashift=cbh=-${shift}:crh=${shift}:edge=smear`);
  const noise = Math.round(t.noise * grain);
  if (noise > 0) {
    filters.push(`noise=c0s=${noise}:c0f=t+u:c1s=${Math.max(1, Math.round(noise * 0.55))}:c1f=t:c2s=${Math.max(1, Math.round(noise * 0.55))}:c2f=t`);
  }
  return filters;
}

/** Measurement-guided studio response (optical envelope, knee, detail, gain noise). */
function toneFiltersStudio(preset, options) {
  const character = clamp(options.character ?? 100, 0, 100) / 100;
  const gainDb = [0, 6, 12, 18].includes(Number(options.gainDb)) ? Number(options.gainDb) : 0;
  const t = preset.signal;
  const mix = (neutral, target) => neutral + (target - neutral) * character;
  const filters = [
    ...opticalEnvelopeFilters(preset, character),
    `eq=contrast=${mix(1, t.contrast).toFixed(4)}:brightness=${mix(0, t.brightness).toFixed(4)}:saturation=${mix(1, t.saturation).toFixed(4)}:gamma=${mix(1, t.gamma).toFixed(4)}`,
    ...kneeFilter(preset, character),
    ...detailFilters(preset, character, gainDb)
  ];
  if (t.measuredZ1Color && character > 0) {
    const amount = (0.025 * character).toFixed(4);
    const magenta = (0.035 * character).toFixed(4);
    filters.push(`selectivecolor=correction_method=relative:reds='-${amount} 0 0 0':blues='0 0 -${amount} 0':magentas='0 0 ${magenta} 0'`);
  }
  filters.push(...noiseFilters(preset, options, gainDb));
  return filters;
}

function toneFilters(preset, options) {
  return isV1Look(options) ? toneFiltersV1(preset, options) : toneFiltersStudio(preset, options);
}

export function buildVideoFilters(presetId, options = {}, probe = {}, { preview = false } = {}) {
  const preset = getPreset(presetId);
  const character = clamp(options.character ?? 100, 0, 100) / 100;
  const lookMode = normalizeLookMode(options.lookMode || options.look);
  const pure = lookMode === "pure-v1";
  const classicV1 = lookMode === "v1";

  // Pure V1: recreate the original 1.0 filter graph end-to-end (color + fit + grade).
  if (pure) {
    const filters = [...sourceColorFiltersV1(probe)];
    if (!preview) filters.push(`fps=${preset.fieldRate}`);
    filters.push(...fitFiltersV1(preset, options, probe), ...toneFiltersV1(preset, options));
    if (!preview) {
      filters.push(`interlace=scan=${preset.fieldOrder}:lowpass=complex`, `format=${preset.pixFmt}`);
    } else {
      const previewWidth = preset.defaultAspect === "4:3" ? 960 : 1280;
      filters.push("format=yuv420p", `scale=${previewWidth}:720:flags=bicubic`, "setsar=1");
    }
    return filters.join(",");
  }

  // Studio / V1 classic: modern format path; classic swaps only the grade stack.
  const filters = [...sourceColorFilters(probe)];
  if (!preview && usesNtscIntegerConform(preset, probe)) filters.push("setpts=PTS*1001/1000");
  if (!preview) filters.push(`fps=${preset.fieldRate}:round=near`);
  filters.push(...fitFiltersStudio(preset, options, probe), ...toneFilters(preset, options));
  if (!preview) {
    filters.push(...targetColorFilters(preset));
    // V1 classic skips measured chroma bandwidth so chromashift stays visible.
    if (!classicV1) filters.push(...chromaBandwidthFilters(preset, character));
    filters.push(`interlace=scan=${preset.fieldOrder}:lowpass=complex`, `format=${preset.pixFmt}`);
  } else {
    const previewWidth = preset.defaultAspect === "4:3" ? 960 : 1280;
    filters.push("format=yuv420p", `scale=${previewWidth}:720:flags=bicubic`, "setsar=1");
  }
  return filters.join(",");
}

export function buildSourcePreviewFilters(probe = {}) {
  return [
    ...sourceColorFilters(probe),
    "scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic",
    "setsar=1",
    "format=yuv420p",
    "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709"
  ].join(",");
}

function audioFilters(preset, options, probe) {
  const filters = [];
  // Pure V1 never applied the 0.1% NTSC audio conform.
  if (!isPureV1Look(options) && usesNtscIntegerConform(preset, probe)) filters.push("atempo=1000/1001");
  const requested = ["clean", "internal", "source"].includes(options.audioPath) ? options.audioPath : preset.audioDefault;
  if (isPureV1Look(options)) {
    // Original 1.0 always used this on-camera path unless source tone was forced later.
    if (requested !== "source") {
      filters.push("highpass=f=70", "lowpass=f=15500", "acompressor=threshold=0.125:ratio=2:attack=15:release=220:makeup=1.35");
    }
  } else if (requested === "internal") {
    filters.push("highpass=f=75", "lowpass=f=15500", "acompressor=threshold=0.18:ratio=1.8:attack=12:release=180:makeup=1.2", "alimiter=limit=0.97:attack=5:release=60");
  }
  filters.push("aresample=48000:resampler=soxr:precision=28:dither_method=triangular_hp");
  return filters.join(",");
}

function commonInputArgs(inputPath, options) {
  const args = ["-hide_banner", "-y"];
  if (Number(options.startSeconds) > 0) args.push("-ss", String(clamp(options.startSeconds, 0, 86400)));
  args.push("-i", inputPath);
  if (Number(options.clipSeconds) > 0) args.push("-t", String(clamp(options.clipSeconds, 1, 60)));
  return args;
}

export function buildMasterArgs({ inputPath, outputPath, presetId, options = {}, probe = {} }) {
  const preset = getPreset(presetId);
  const pure = isPureV1Look(options);
  const args = [
    ...commonInputArgs(inputPath, options),
    "-map", "0:v:0", "-map", "0:a?",
    "-vf", buildVideoFilters(presetId, options, probe),
    "-r", preset.frameRate,
    ...(pure ? [] : ["-fps_mode", "cfr"]),
    "-metadata", `comment=Tape Forge · ${preset.name} ${preset.badge}${pure ? " · Pure V1" : ""}`
  ];
  args.push("-af", audioFilters(preset, options, probe));
  if (preset.family === "dv") {
    args.push(
      "-c:v", "dvvideo", "-pix_fmt", preset.pixFmt,
      "-flags", "+ildct+ilme", "-top", preset.fieldOrder === "tff" ? "1" : "0",
      ...(pure ? [] : colorOutputArgs(preset)),
      "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2",
      "-f", "mov", outputPath
    );
  } else if (pure) {
    // Original 1.0 HDV encode args (no profile/level/color tagging extras).
    args.push(
      "-c:v", "mpeg2video", "-pix_fmt", "yuv420p",
      "-b:v", "25M", "-minrate", "25M", "-maxrate", "25M", "-bufsize", "7000000",
      "-g", String(preset.gop), "-bf", "2", "-sc_threshold", "1000000000",
      "-flags", "+ildct+ilme", "-top", "1",
      "-c:a", "mp2", "-b:a", "384k", "-ar", "48000", "-ac", "2",
      "-muxrate", "28800000", "-mpegts_m2ts_mode", "1", "-f", "mpegts", outputPath
    );
  } else {
    args.push(
      "-c:v", "mpeg2video", "-pix_fmt", "yuv420p",
      "-profile:v", "main", "-level:v", "6",
      "-b:v", "25M", "-minrate", "25M", "-maxrate", "25M", "-bufsize", "7000000",
      "-g", String(preset.gop), "-bf", "2", "-sc_threshold", "1000000000",
      "-mpv_flags", "+strict_gop",
      "-flags", "+ildct+ilme", "-top", "1",
      ...colorOutputArgs(preset), "-chroma_sample_location", "left",
      "-c:a", "mp2", "-b:a", "384k", "-ar", "48000", "-ac", "2",
      "-muxrate", "28800000", "-mpegts_m2ts_mode", "1", "-f", "mpegts", outputPath
    );
  }
  return args;
}

export function buildShareArgs({ inputPath, outputPath, presetId, aspect = "4:3", dvd = false }) {
  const preset = getPreset(presetId);
  const wide = preset.family === "hdv" || aspect === "16:9";
  const width = wide ? (preset.family === "hdv" && !dvd ? 1920 : 1280) : 960;
  const deinterlaceMode = dvd ? "send_frame" : "send_field";
  return [
    "-hide_banner", "-y", "-i", inputPath,
    "-map", "0:v:0", "-map", "0:a?",
    "-vf", `bwdif=mode=${deinterlaceMode}:parity=${preset.fieldOrder}:deint=all,scale=${width}:720:flags=bicubic,setsar=1,colorspace=all=bt709:range=tv:format=yuv420p:dither=fsb,setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709`,
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-profile:v", "high", "-level", "4.2",
    "-color_range", "tv", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-chroma_sample_location", "left",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart",
    "-metadata", `comment=Tape Forge ${dvd ? "DVD-release" : "playback"} copy · ${preset.name}`,
    outputPath
  ];
}

export function buildDvdArgs({ inputPath, outputPath, presetId, aspect = "4:3", quality = "standard" }) {
  const preset = getPreset(presetId);
  const pal = preset.standard === "PAL";
  const wide = preset.family === "hdv" || aspect === "16:9";
  const width = 720;
  const height = pal ? 576 : 480;
  const sar = wide ? (pal ? "64/45" : "32/27") : (pal ? "16/15" : "8/9");
  const gop = pal ? 12 : 15;
  const rates = quality === "hq"
    ? { average: "8000k", maximum: "9000k" }
    : quality === "compressed"
      ? { average: "3000k", maximum: "6000k" }
      : { average: "5500k", maximum: "8000k" };
  const color = targetColor({ family: "dv", standard: pal ? "PAL" : "NTSC" });
  return [
    "-hide_banner", "-y", "-i", inputPath,
    "-map", "0:v:0", "-map", "0:a?",
    "-vf", `scale=${width}:${height}:flags=bicubic:interl=1,setsar=${sar},colorspace=all=${color.all}:range=tv:format=yuv420p:dither=fsb,setparams=range=limited:color_primaries=${color.primaries}:color_trc=${color.transfer}:colorspace=${color.matrix}`,
    "-r", preset.frameRate,
    "-c:v", "mpeg2video", "-pix_fmt", "yuv420p",
    "-b:v", rates.average, "-maxrate", rates.maximum, "-bufsize", "1835008",
    "-g", String(gop), "-bf", "2", "-sc_threshold", "1000000000",
    "-flags", "+ildct+ilme", "-top", preset.fieldOrder === "tff" ? "1" : "0",
    "-color_range", "tv", "-color_primaries", color.primaries, "-color_trc", color.transfer, "-colorspace", color.matrix, "-chroma_sample_location", "left",
    "-c:a", "ac3", "-b:a", "192k", "-ar", "48000", "-ac", "2",
    "-packetsize", "2048", "-muxrate", "10080000", "-f", "dvd",
    "-metadata", `comment=Tape Forge DVD release generation · ${preset.name}`,
    outputPath
  ];
}

export function outputName(originalName, presetId, delivery = "share", sample = false) {
  const preset = getPreset(presetId);
  const base = path.basename(originalName, path.extname(originalName)).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "clip";
  const suffix = sample ? "-sample" : "";
  const generation = delivery === "dvd" ? "-dvd-release" : "";
  return `${base}-${presetId}${generation}${suffix}${delivery === "master" ? preset.nativeExtension : ".mp4"}`;
}

export function qualityReport(probe, presetId) {
  const preset = getPreset(presetId);
  const video = videoStream(probe);
  const fps = parseRate(video.avg_frame_rate || video.r_frame_rate);
  const nominalFps = parseRate(video.r_frame_rate);
  const fieldOrder = String(video.field_order || "").toLowerCase();
  const interlaced = fieldOrder && !["progressive", "unknown"].includes(fieldOrder);
  const targetFieldRate = preset.standard === "PAL" ? 50 : 59.94;
  const targetFrameRate = preset.standard === "PAL" ? 25 : 29.97;
  const hasFieldCadence = fps >= targetFieldRate - 1 || (interlaced && fps >= targetFrameRate - 1);
  const checks = [];
  checks.push({
    id: "cadence",
    status: hasFieldCadence ? "good" : fps >= targetFrameRate - 1 ? "warn" : "bad",
    label: fps ? `${fps.toFixed(2)} ${interlaced ? "interlaced" : "progressive"} fps source` : "Unknown frame rate",
    detail: hasFieldCadence
      ? interlaced
        ? `${fps.toFixed(2)} interlaced frames contain about ${targetFieldRate} distinct temporal fields each second.`
        : usesNtscIntegerConform(preset, probe)
          ? `Enough unique frames for true ${preset.standard === "PAL" ? "50i" : "59.94i"} field motion; exact-integer NTSC footage will be conformed by 0.1% instead of periodically dropping frames.`
          : `Enough unique frames for true ${preset.standard === "PAL" ? "50i" : "59.94i"} field motion.`
      : `The conversion will be interlaced, but missing temporal fields cannot be recovered. Shoot ${preset.standard === "PAL" ? "50" : "59.94/60"} fps next time.`
  });
  const likelyVfr = fps > 0 && nominalFps > 0 && Math.abs(fps - nominalFps) > 0.5;
  checks.push({
    id: "timing",
    status: likelyVfr ? "warn" : "good",
    label: likelyVfr ? "Variable cadence detected" : "Stable source cadence",
    detail: likelyVfr
      ? "Tape Forge will normalize timing, but locked-frame-rate capture avoids uneven field spacing. Disable Auto FPS next time."
      : "Frame timestamps are suitable for a regular tape field clock."
  });
  const width = Number(video.width || 0);
  const height = Number(video.height || 0);
  checks.push({
    id: "resolution",
    status: width >= preset.displayWidth && height >= preset.height ? "good" : "warn",
    label: width && height ? `${width} × ${height}` : "Unknown resolution",
    detail: width >= preset.displayWidth && height >= preset.height ? "Enough spatial detail for the camera raster." : "Upscaling is possible, but cannot recreate optical detail."
  });
  const appleLog = isAppleLogProbe(probe);
  const hdr = isHdrProbe(probe);
  const taggedSdr = ["bt709", "smpte170m", "bt470bg"].includes(video.color_space);
  checks.push({
    id: "range",
    status: appleLog ? "bad" : hdr || !taggedSdr ? "warn" : "good",
    label: appleLog ? "Apple Log source" : hdr ? "HDR source detected" : taggedSdr ? "Tagged SDR source" : "Ambiguous SDR metadata",
    detail: appleLog
      ? "Convert Apple Log with Apple's camera LUT before Tape Forge; its scene-referred rendering cannot be inferred safely from tags alone."
      : hdr
        ? "Tape Forge will tone-map PQ/HLG to Rec.709. For the cleanest match, disable HDR while shooting."
        : taggedSdr
          ? "The source is normalized explicitly before the target Rec.601/Rec.709 camera matrix is applied."
          : "Tape Forge assumes Rec.709 and respects full/limited range metadata. Confirm the clip is not log-encoded."
  });
  return checks;
}
