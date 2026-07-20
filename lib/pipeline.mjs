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

function toneFilters(preset, options) {
  const character = clamp(options.character ?? 70, 0, 100) / 100;
  const grain = clamp(options.grain ?? 35, 0, 100) / 100;
  const t = preset.tone;
  const mix = (neutral, target) => neutral + (target - neutral) * character;
  const filters = [
    `eq=contrast=${mix(1, t.contrast).toFixed(4)}:brightness=${mix(0, t.brightness).toFixed(4)}:saturation=${mix(1, t.saturation).toFixed(4)}:gamma=${mix(1, t.gamma).toFixed(4)}`,
    `colorlevels=rimax=${mix(1, t.clip).toFixed(4)}:gimax=${mix(1, t.clip).toFixed(4)}:bimax=${mix(1, t.clip).toFixed(4)}`,
    `unsharp=5:5:${(t.sharpen * character).toFixed(3)}:3:3:0`
  ];
  const shift = Math.round(t.chromaShift * character);
  if (shift > 0) filters.push(`chromashift=cbh=-${shift}:crh=${shift}:edge=smear`);
  const noise = Math.round(t.noise * grain);
  if (noise > 0) filters.push(`noise=c0s=${noise}:c0f=t+u:c1s=${Math.max(1, Math.round(noise * 0.55))}:c1f=t:c2s=${Math.max(1, Math.round(noise * 0.55))}:c2f=t`);
  return filters;
}

export function buildVideoFilters(presetId, options = {}, probe = {}, { preview = false } = {}) {
  const preset = getPreset(presetId);
  const filters = [];
  if (isHdrProbe(probe)) {
    filters.push("zscale=t=linear:npl=100", "format=gbrpf32le", "tonemap=tonemap=hable:desat=0", "zscale=p=bt709:t=bt709:m=bt709:r=tv", "format=yuv444p");
  } else {
    filters.push("setrange=limited");
  }
  if (!preview) filters.push(`fps=${preset.fieldRate}`);
  filters.push(...fitFilters(preset, options, probe), ...toneFilters(preset, options));
  if (!preview) {
    filters.push(`interlace=scan=${preset.fieldOrder}:lowpass=complex`, `format=${preset.pixFmt}`);
  } else {
    const previewWidth = preset.defaultAspect === "4:3" ? 960 : 1280;
    filters.push("format=yuv420p", `scale=${previewWidth}:720:flags=bicubic`, "setsar=1");
  }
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
    "-metadata", `comment=Tape Forge · ${preset.name} ${preset.badge}`
  ];
  if (options.cameraAudio !== false) {
    args.push("-af", "highpass=f=70,lowpass=f=15500,acompressor=threshold=0.125:ratio=2:attack=15:release=220:makeup=1.35");
  }
  if (preset.family === "dv") {
    args.push(
      "-c:v", "dvvideo", "-pix_fmt", preset.pixFmt,
      "-flags", "+ildct+ilme", "-top", preset.fieldOrder === "tff" ? "1" : "0",
      "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2",
      "-f", "mov", outputPath
    );
  } else {
    args.push(
      "-c:v", "mpeg2video", "-pix_fmt", "yuv420p",
      "-b:v", "25M", "-minrate", "25M", "-maxrate", "25M", "-bufsize", "7000000",
      "-g", String(preset.gop), "-bf", "2", "-sc_threshold", "1000000000",
      "-flags", "+ildct+ilme", "-top", "1",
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
    "-vf", `bwdif=mode=${deinterlaceMode}:parity=${preset.fieldOrder}:deint=all,scale=${width}:720:flags=bicubic,setsar=1,format=yuv420p`,
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-profile:v", "high", "-level", "4.2",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart",
    "-metadata", `comment=Tape Forge ${dvd ? "DVD-release" : "playback"} copy · ${preset.name}`,
    outputPath
  ];
}

export function buildDvdArgs({ inputPath, outputPath, presetId, aspect = "4:3" }) {
  const preset = getPreset(presetId);
  const pal = preset.standard === "PAL";
  const wide = preset.family === "hdv" || aspect === "16:9";
  const width = 720;
  const height = pal ? 576 : 480;
  const sar = wide ? (pal ? "64/45" : "32/27") : (pal ? "16/15" : "8/9");
  const gop = pal ? 12 : 15;
  return [
    "-hide_banner", "-y", "-i", inputPath,
    "-map", "0:v:0", "-map", "0:a?",
    "-vf", `scale=${width}:${height}:flags=bicubic:interl=1,setsar=${sar},format=yuv420p`,
    "-r", preset.frameRate,
    "-c:v", "mpeg2video", "-pix_fmt", "yuv420p",
    "-b:v", "5500k", "-maxrate", "8000k", "-bufsize", "1835008",
    "-g", String(gop), "-bf", "2", "-sc_threshold", "1000000000",
    "-flags", "+ildct+ilme", "-top", preset.fieldOrder === "tff" ? "1" : "0",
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
  const video = probe?.streams?.find((stream) => stream.codec_type === "video") || {};
  const fps = parseRate(video.avg_frame_rate || video.r_frame_rate);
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
        : `Enough unique frames for true ${preset.standard === "PAL" ? "50i" : "59.94i"} field motion.`
      : `The conversion will be interlaced, but missing temporal fields cannot be recovered. Shoot ${preset.standard === "PAL" ? "50" : "59.94/60"} fps next time.`
  });
  const width = Number(video.width || 0);
  const height = Number(video.height || 0);
  checks.push({
    id: "resolution",
    status: width >= preset.displayWidth && height >= preset.height ? "good" : "warn",
    label: width && height ? `${width} × ${height}` : "Unknown resolution",
    detail: width >= preset.displayWidth && height >= preset.height ? "Enough spatial detail for the camera raster." : "Upscaling is possible, but cannot recreate optical detail."
  });
  checks.push({
    id: "range",
    status: isHdrProbe(probe) ? "warn" : "good",
    label: isHdrProbe(probe) ? "HDR source detected" : "SDR / standard-range source",
    detail: isHdrProbe(probe) ? "Tape Forge will tone-map to Rec.709. For the cleanest match, disable HDR while shooting." : "A good starting point for period Rec.601/Rec.709 video."
  });
  return checks;
}
