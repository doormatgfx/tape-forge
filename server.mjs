import http from "node:http";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import {
  buildDvdArgs,
  buildMasterArgs,
  buildShareArgs,
  buildSourcePreviewFilters,
  isHdrProbe,
  normalizeLookMode,
  outputName,
  qualityReport
} from "./lib/pipeline.mjs";
import { getPreset, publicPresets } from "./lib/presets.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const WORK = path.join(ROOT, ".work");
const OUTPUTS = path.join(ROOT, "outputs");
const PORT = Number(process.env.TAPE_FORGE_PORT || 4173);
const HOST = "127.0.0.1";
const MAX_UPLOAD = 250 * 1024 * 1024 * 1024;
const sessions = new Map();

await mkdir(WORK, { recursive: true });
await mkdir(OUTPUTS, { recursive: true });

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m2t": "video/mp2t"
};

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store"
  });
  res.end(payload);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error("Request body is too large");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function safeName(name = "clip.mov") {
  return path.basename(name).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "-").slice(0, 180) || "clip.mov";
}

function sessionView(session) {
  return {
    id: session.id,
    originalName: session.originalName,
    uploaded: Boolean(session.inputPath),
    sourcePreview: session.sourcePreview || null,
    sourcePreviewReady: Boolean(session.sourcePreviewPath),
    probe: session.probe,
    job: session.job ? {
      status: session.job.status,
      phase: session.job.phase,
      progress: session.job.progress,
      error: session.job.error
    } : null,
    output: session.output ? {
      name: session.output.name,
      size: session.output.size,
      delivery: session.output.delivery,
      sourceOffset: session.output.sourceOffset || 0,
      reviewAvailable: Boolean(session.reviewPath)
    } : null
  };
}

async function ensureSourcePreview(session) {
  if (!session.inputPath || !session.probe) throw new Error("Upload a video first");
  if (session.sourcePreviewPath && session.sourcePreview) {
    return { sourcePreview: session.sourcePreview, reused: true };
  }
  if (session.previewBuilding) {
    throw Object.assign(new Error("A browser preview is already being prepared"), { status: 409 });
  }
  session.previewBuilding = true;
  try {
    const previewPath = path.join(WORK, session.id, "source-preview.mp4");
    const preview = await createSourcePreview(session.inputPath, previewPath, session.probe);
    session.sourcePreviewPath = previewPath;
    session.sourcePreview = preview;
    return { sourcePreview: preview, reused: false };
  } finally {
    session.previewBuilding = false;
  }
}

function emit(session, type, data) {
  const event = { type, ...data, at: Date.now() };
  session.events.push(event);
  if (session.events.length > 80) session.events.shift();
  const frame = `event: ${type}\ndata: ${JSON.stringify(event)}\n\n`;
  for (const client of session.clients) client.write(frame);
}

function collectProcess(command, args, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    const stdout = [];
    const stderr = [];
    let bytes = 0;
    child.stdout.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes <= maxBytes) stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes <= maxBytes) stderr.push(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
      else reject(new Error(Buffer.concat(stderr).toString("utf8").trim().slice(-4000) || `${command} exited with code ${code}`));
    });
  });
}

async function probeFile(filePath) {
  const stdout = await collectProcess("ffprobe", [
    "-v", "error", "-show_format", "-show_streams", "-print_format", "json", filePath
  ]);
  const probe = JSON.parse(stdout);
  const video = probe.streams?.find((stream) => stream.codec_type === "video");
  if (!video) throw new Error("No video stream was found in this file");
  return probe;
}

async function createSourcePreview(inputPath, outputPath, probe) {
  const video = probe.streams?.find((stream) => stream.codec_type === "video") || {};
  const sourceDuration = Math.max(1, Number(probe.format?.duration || 120));
  const canRemux = video.codec_name === "h264" && !isHdrProbe(probe);
  const duration = canRemux ? sourceDuration : Math.min(120, sourceDuration);
  const common = [
    "-hide_banner", "-y", "-i", inputPath, "-t", String(duration),
    "-map", "0:v:0", "-map", "0:a?"
  ];
  if (canRemux) {
    await collectProcess("ffmpeg", [
      ...common,
      "-c:v", "copy", "-tag:v", "avc1",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      "-movflags", "+faststart", "-f", "mp4", outputPath
    ]);
    return { mode: "remux", duration, limited: false };
  }

  const filters = buildSourcePreviewFilters(probe);
  try {
    await collectProcess("ffmpeg", [
      ...common,
      "-vf", filters,
      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "27", "-profile:v", "high",
      "-color_range", "tv", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      "-movflags", "+faststart", "-f", "mp4", outputPath
    ]);
    return { mode: "transcode", duration, limited: duration < sourceDuration };
  } catch (transcodeError) {
    if (!["hevc", "h265"].includes(video.codec_name)) throw transcodeError;
    await collectProcess("ffmpeg", [
      ...common,
      "-c:v", "copy", "-tag:v", "hvc1",
      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
      "-movflags", "+faststart", "-f", "mp4", outputPath
    ]);
    return { mode: "hevc-remux", duration, limited: duration < sourceDuration };
  }
}

function ffmpegWithProgress(args, duration, session, job, phase, phaseStart, phaseSpan) {
  return new Promise((resolve, reject) => {
    const outputPath = args.at(-1);
    const fullArgs = [...args.slice(0, -1), "-progress", "pipe:1", "-nostats", outputPath];
    const child = spawn("ffmpeg", fullArgs, { windowsHide: true });
    job.child = child;
    job.phase = phase;
    let progressBuffer = "";
    let errorBuffer = "";
    let lastEmit = 0;
    emit(session, "progress", { phase, progress: phaseStart, message: phase });
    child.stdout.on("data", (chunk) => {
      progressBuffer += chunk.toString();
      const lines = progressBuffer.split(/\r?\n/);
      progressBuffer = lines.pop() || "";
      for (const line of lines) {
        const [key, value] = line.split("=", 2);
        if (key !== "out_time_us" && key !== "out_time_ms") continue;
        const seconds = Number(value) / 1_000_000;
        const local = duration > 0 ? Math.min(0.995, seconds / duration) : 0;
        const total = Math.round((phaseStart + local * phaseSpan) * 1000) / 10;
        job.progress = total;
        if (Date.now() - lastEmit > 200) {
          lastEmit = Date.now();
          emit(session, "progress", { phase, progress: total, message: phase });
        }
      }
    });
    child.stderr.on("data", (chunk) => {
      errorBuffer = (errorBuffer + chunk.toString()).slice(-12000);
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      job.child = null;
      if (job.cancelled) reject(new Error("Conversion cancelled"));
      else if (code === 0) resolve();
      else reject(new Error(errorBuffer.trim().slice(-5000) || `FFmpeg stopped (${signal || code})`));
    });
  });
}

async function startConversion(session, request) {
  if (!session.inputPath || !session.probe) throw new Error("Upload a video first");
  if (session.job?.status === "running") throw new Error("A conversion is already running");
  const preset = getPreset(request.presetId || "pd170-ntsc");
  const delivery = request.delivery === "master" ? "master" : request.delivery === "dvd" ? "dvd" : "share";
  const sample = Boolean(request.sample);
  const lookMode = normalizeLookMode(request.lookMode);
  const options = {
    aspect: request.aspect === "16:9" ? "16:9" : "4:3",
    fit: request.fit === "letterbox" ? "letterbox" : "crop",
    lookMode,
    character: Number(request.character ?? 100),
    grain: Number(request.grain ?? 50),
    gainDb: [0, 6, 12, 18].includes(Number(request.gainDb)) ? Number(request.gainDb) : 0,
    lensMatch: request.lensMatch !== false,
    sourceFocal: Number(request.sourceFocal ?? 26),
    cameraZoom: Number(request.cameraZoom ?? 1),
    wideAdapter: request.wideAdapter === true,
    audioPath: ["clean", "internal", "source"].includes(request.audioPath) ? request.audioPath : preset.audioDefault,
    dvdQuality: ["hq", "standard", "compressed"].includes(request.dvdQuality) ? request.dvdQuality : "standard",
    startSeconds: sample ? Math.max(0, Number(request.startSeconds || 0)) : 0,
    clipSeconds: sample ? 5 : 0
  };
  const name = outputName(session.originalName, preset.id, delivery, sample);
  const finalPath = path.join(OUTPUTS, `${Date.now()}-${name}`);
  const nativeName = outputName(session.originalName, preset.id, "master", sample);
  const cameraMasterPath = delivery === "master" ? finalPath : path.join(WORK, session.id, nativeName);
  const dvdIntermediatePath = path.join(WORK, session.id, `${path.basename(nativeName, path.extname(nativeName))}-dvd.mpg`);
  const duration = sample ? 5 : Number(session.probe.format?.duration || 0);
  const job = session.job = {
    status: "running", phase: "Preparing", progress: 0, cancelled: false, child: null, error: null
  };
  session.output = null;
  session.reviewPath = null;

  try {
    const masterArgs = buildMasterArgs({
      inputPath: session.inputPath,
      outputPath: cameraMasterPath,
      presetId: preset.id,
      options,
      probe: session.probe
    });
    const cameraSpan = delivery === "master" ? 0.9 : delivery === "dvd" ? 0.58 : 0.88;
    await ffmpegWithProgress(masterArgs, duration, session, job, `Recording through ${preset.badge}`, 0, cameraSpan);
    if (delivery === "dvd") {
      const dvdArgs = buildDvdArgs({
        inputPath: cameraMasterPath,
        outputPath: dvdIntermediatePath,
        presetId: preset.id,
        aspect: options.aspect,
        quality: options.dvdQuality
      });
      await ffmpegWithProgress(dvdArgs, duration, session, job, "Authoring the DVD generation", 0.58, 0.30);
      await unlink(cameraMasterPath).catch(() => {});
      const shareArgs = buildShareArgs({
        inputPath: dvdIntermediatePath,
        outputPath: finalPath,
        presetId: preset.id,
        aspect: options.aspect,
        dvd: true
      });
      await ffmpegWithProgress(shareArgs, duration, session, job, "Ripping the playback copy", 0.88, 0.12);
      await unlink(dvdIntermediatePath).catch(() => {});
    }
    if (delivery === "share") {
      const shareArgs = buildShareArgs({ inputPath: cameraMasterPath, outputPath: finalPath, presetId: preset.id, aspect: options.aspect });
      await ffmpegWithProgress(shareArgs, duration, session, job, "Making playback copy", 0.88, 0.12);
      await unlink(cameraMasterPath).catch(() => {});
    }
    if (delivery === "master") {
      const reviewPath = path.join(WORK, session.id, `${path.basename(name, path.extname(name))}-review.mp4`);
      const reviewArgs = buildShareArgs({
        inputPath: finalPath,
        outputPath: reviewPath,
        presetId: preset.id,
        aspect: options.aspect
      });
      await ffmpegWithProgress(reviewArgs, duration, session, job, "Making browser review copy", 0.9, 0.1);
      session.reviewPath = reviewPath;
    } else {
      session.reviewPath = finalPath;
    }
    const outputStat = await stat(finalPath);
    session.output = { path: finalPath, name, size: outputStat.size, delivery, sourceOffset: options.startSeconds || 0 };
    job.status = "complete";
    job.phase = "Complete";
    job.progress = 100;
    emit(session, "complete", { progress: 100, output: sessionView(session).output });
  } catch (error) {
    await unlink(finalPath).catch(() => {});
    if (delivery !== "master") await unlink(cameraMasterPath).catch(() => {});
    if (delivery === "dvd") await unlink(dvdIntermediatePath).catch(() => {});
    job.status = job.cancelled ? "cancelled" : "error";
    job.phase = job.cancelled ? "Cancelled" : "Conversion failed";
    job.error = error.message;
    emit(session, job.cancelled ? "cancelled" : "error", { message: error.message });
  }
}

async function streamFile(req, res, filePath, downloadName = null) {
  const info = await stat(filePath);
  const range = req.headers.range;
  const headers = {
    "Accept-Ranges": "bytes",
    "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream"
  };
  if (downloadName) headers["Content-Disposition"] = `attachment; filename="${safeName(downloadName)}"`;
  if (!range) {
    res.writeHead(200, { ...headers, "Content-Length": info.size });
    createReadStream(filePath).pipe(res);
    return;
  }
  const match = /bytes=(\d*)-(\d*)/.exec(range);
  const start = match?.[1] ? Number(match[1]) : 0;
  const end = match?.[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
  if (!match || start > end || start >= info.size) {
    res.writeHead(416, { "Content-Range": `bytes */${info.size}` });
    res.end();
    return;
  }
  res.writeHead(206, {
    ...headers,
    "Content-Length": end - start + 1,
    "Content-Range": `bytes ${start}-${end}/${info.size}`
  });
  createReadStream(filePath, { start, end }).pipe(res);
}

async function serveStatic(res, pathname) {
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.resolve(PUBLIC, requested);
  if (!filePath.startsWith(`${PUBLIC}${path.sep}`)) throw Object.assign(new Error("Not found"), { status: 404 });
  const body = await readFile(filePath);
  res.writeHead(200, {
    "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream",
    "Content-Length": body.length,
    "Cache-Control": "no-cache"
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const parts = url.pathname.split("/").filter(Boolean);
  try {
    if (url.pathname === "/api/health" && req.method === "GET") {
      let ffmpeg = true;
      try { await collectProcess("ffmpeg", ["-version"], 8192); } catch { ffmpeg = false; }
      return json(res, 200, { ok: ffmpeg, ffmpeg, presets: publicPresets() });
    }

    if (url.pathname === "/api/sessions" && req.method === "POST") {
      const id = randomUUID();
      await mkdir(path.join(WORK, id), { recursive: true });
      const session = { id, createdAt: Date.now(), clients: new Set(), events: [], job: null, output: null };
      sessions.set(id, session);
      return json(res, 201, sessionView(session));
    }

    if (parts[0] === "api" && parts[1] === "sessions" && parts[2]) {
      const session = sessions.get(parts[2]);
      if (!session) return json(res, 404, { error: "This session has expired. Refresh the page to begin again." });
      const action = parts[3];

      if (!action && req.method === "GET") return json(res, 200, sessionView(session));

      if (action === "events" && req.method === "GET") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no"
        });
        res.write(": connected\n\n");
        session.clients.add(res);
        for (const event of session.events.slice(-3)) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        req.on("close", () => session.clients.delete(res));
        return;
      }

      if (action === "input" && req.method === "PUT") {
        if (session.job?.status === "running") return json(res, 409, { error: "Wait for the current conversion to finish" });
        const length = Number(req.headers["content-length"] || 0);
        if (!length) return json(res, 411, { error: "The upload size is required" });
        if (length > MAX_UPLOAD) return json(res, 413, { error: "Video exceeds the 250 GB local upload limit" });
        const originalName = safeName(url.searchParams.get("name") || "iphone-clip.mov");
        const wantPreview = !["0", "false", "no"].includes(String(url.searchParams.get("preview") || "1").toLowerCase());
        const inputPath = path.join(WORK, session.id, `source${path.extname(originalName).toLowerCase() || ".mov"}`);
        await pipeline(req, createWriteStream(inputPath, { flags: "w" }));
        try {
          const probe = await probeFile(inputPath);
          session.inputPath = inputPath;
          session.originalName = originalName;
          session.probe = probe;
          session.sourcePreviewPath = null;
          session.sourcePreview = null;
          session.output = null;
          session.job = null;
          session.reviewPath = null;
          if (wantPreview) {
            const previewPath = path.join(WORK, session.id, "source-preview.mp4");
            const preview = await createSourcePreview(inputPath, previewPath, probe);
            session.sourcePreviewPath = previewPath;
            session.sourcePreview = preview;
          }
          return json(res, 201, { ...sessionView(session), reports: Object.fromEntries(publicPresets().map((preset) => [preset.id, qualityReport(probe, preset.id)])) });
        } catch (error) {
          await unlink(inputPath).catch(() => {});
          throw error;
        }
      }

      if (action === "input" && req.method === "GET" && session.inputPath) {
        return await streamFile(req, res, session.inputPath);
      }

      if (action === "source-preview" && req.method === "POST") {
        if (session.job?.status === "running") return json(res, 409, { error: "Wait for the current conversion to finish" });
        const result = await ensureSourcePreview(session);
        return json(res, result.reused ? 200 : 201, {
          sourcePreview: result.sourcePreview,
          sourcePreviewReady: true
        });
      }

      if (action === "source-preview" && req.method === "GET" && session.sourcePreviewPath) {
        return await streamFile(req, res, session.sourcePreviewPath);
      }

      if (action === "convert" && req.method === "POST") {
        const body = await readJson(req);
        if (session.job?.status === "running") return json(res, 409, { error: "A conversion is already running" });
        getPreset(body.presetId || "pd170-ntsc");
        void startConversion(session, body);
        return json(res, 202, { accepted: true });
      }

      if (action === "job" && req.method === "DELETE") {
        if (!session.job || session.job.status !== "running") return json(res, 409, { error: "No conversion is running" });
        session.job.cancelled = true;
        session.job.child?.kill("SIGINT");
        setTimeout(() => session.job?.child?.kill("SIGKILL"), 3000).unref();
        return json(res, 202, { cancelling: true });
      }

      if (action === "output" && req.method === "GET" && session.output) {
        return await streamFile(req, res, session.output.path, url.searchParams.get("inline") === "1" ? null : session.output.name);
      }

      if (action === "review" && req.method === "GET" && session.reviewPath) {
        return await streamFile(req, res, session.reviewPath);
      }
    }

    if (req.method === "GET") return await serveStatic(res, url.pathname);
    json(res, 404, { error: "Not found" });
  } catch (error) {
    const status = error.code === "ENOENT" ? 404 : error.status || 500;
    json(res, status, { error: error.message || "Unexpected error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  TAPE FORGE is ready at http://${HOST}:${PORT}\n`);
  console.log("  Keep this terminal open while converting. Press Ctrl+C to stop.\n");
});
