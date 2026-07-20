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

function fitFilters(preset, options, probe) {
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

function toneFilters(preset, options) {
  const character = clamp(options.character ?? 100, 0, 100) / 100;
  const noiseCalibration = clamp(options.grain ?? 50, 0, 100) / 50;
  const gainDb = [0, 6, 12, 18].includes(Number(options.gainDb)) ? Number(options.gainDb) : 0;
  const t = preset.signal;
  const mix = (neutral, target) => neutral + (target - neutral) * character;
  const filters = [
    `eq=contrast=${mix(1, t.contrast).toFixed(4)}:brightness=${mix(0, t.brightness).toFixed(4)}:saturation=${mix(1, t.saturation).toFixed(4)}:gamma=${mix(1, t.gamma).toFixed(4)}`,
    `unsharp=5:3:${(t.sharpen * character).toFixed(3)}:3:3:0`,
    `unsharp=3:5:${(t.verticalDetail * character * 0.35).toFixed(3)}:3:3:0`
  ];
  if (t.measuredZ1Color && character > 0) {
    const amount = (0.025 * character).toFixed(4);
    const magenta = (0.035 * character).toFixed(4);
    filters.push(`selectivecolor=correction_method=relative:reds='-${amount} 0 0 0':blues='0 0 -${amount} 0':magentas='0 0 ${magenta} 0'`);
  }
  const gainAmplitude = 10 ** (gainDb / 20);
  const noise = Math.min(36, Math.round(t.baseNoise * noiseCalibration * gainAmplitude));
  if (noise > 0) filters.push(`noise=c0s=${noise}:c0f=t+u:c1s=${Math.max(1, Math.round(noise * 0.55))}:c1f=t:c2s=${Math.max(1, Math.round(noise * 0.55))}:c2f=t`);
  return filters;
}

export function buildVideoFilters(presetId, options = {}, probe = {}, { preview = false } = {}) {
  const preset = getPreset(presetId);
  const filters = [...sourceColorFilters(probe)];
  if (!preview && usesNtscIntegerConform(preset, probe)) filters.push("setpts=PTS*1001/1000");
  if (!preview) filters.push(`fps=${preset.fieldRate}:round=near`);
  filters.push(...fitFilters(preset, options, probe), ...toneFilters(preset, options));
  if (!preview) {
    filters.push(...targetColorFilters(preset));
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
  if (usesNtscIntegerConform(preset, probe)) filters.push("atempo=1000/1001");
  const requested = ["clean", "internal", "source"].includes(options.audioPath) ? options.audioPath : preset.audioDefault;
  if (requested === "internal") {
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
  const args = [
    ...commonInputArgs(inputPath, options),
    "-map", "0:v:0", "-map", "0:a?",
    "-vf", buildVideoFilters(presetId, options, probe),
    "-r", preset.frameRate,
    "-fps_mode", "cfr",
    "-metadata", `comment=Tape Forge · ${preset.name} ${preset.badge}`
  ];
  args.push("-af", audioFilters(preset, options, probe));
  if (preset.family === "dv") {
    args.push(
      "-c:v", "dvvideo", "-pix_fmt", preset.pixFmt,
      "-flags", "+ildct+ilme", "-top", preset.fieldOrder === "tff" ? "1" : "0",
      ...colorOutputArgs(preset),
      "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2",
      "-f", "mov", outputPath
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
