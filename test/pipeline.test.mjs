import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  buildDvdArgs,
  buildMasterArgs,
  buildShareArgs,
  buildSourcePreviewFilters,
  buildVideoFilters,
  outputName,
  qualityReport
} from "../lib/pipeline.mjs";

const SDR_PROBE = {
  streams: [{ codec_type: "video", width: 3840, height: 2160, avg_frame_rate: "60000/1001", r_frame_rate: "60000/1001", color_range: "tv", color_space: "bt709", color_transfer: "bt709", color_primaries: "bt709" }],
  format: { duration: "10" }
};

test("PD170 NTSC pipeline creates true field-rate DV 4:1:1", () => {
  const filters = buildVideoFilters("pd170-ntsc", { aspect: "4:3", fit: "crop", character: 100, grain: 50 }, SDR_PROBE);
  assert.match(filters, /fps=60000\/1001/);
  assert.match(filters, /interlace=scan=bff/);
  assert.match(filters, /format=yuv411p/);
  assert.match(filters, /setsar=8\/9/);
  assert.match(filters, /colorspace=all=smpte170m/);
  const args = buildMasterArgs({ inputPath: "in.mov", outputPath: "out.mov", presetId: "pd170-ntsc", options: {}, probe: SDR_PROBE });
  assert.ok(args.includes("dvvideo"));
  assert.ok(args.includes("pcm_s16le"));
  assert.equal(args.at(-1), "out.mov");
});

test("lens match combines the 26 mm source view with the output framing crop", () => {
  const pd = buildVideoFilters("pd170-ntsc", { aspect: "4:3", fit: "crop", lensMatch: true }, SDR_PROBE);
  const z1 = buildVideoFilters("z1-ntsc", { aspect: "16:9", fit: "crop", lensMatch: true }, SDR_PROBE);
  assert.match(pd, /crop=iw\*0\.80247:ih\*0\.80247/);
  assert.match(z1, /crop=iw\*0\.80000:ih\*0\.80000/);
  const disabled = buildVideoFilters("pd170-ntsc", { aspect: "4:3", fit: "crop", lensMatch: false }, SDR_PROBE);
  assert.doesNotMatch(disabled, /crop=iw\*0\.80247/);
});

test("Z1U pipeline uses HDV raster, MPEG-2 rate, and 15-frame GOP", () => {
  const filters = buildVideoFilters("z1-ntsc", {}, SDR_PROBE);
  assert.match(filters, /scale=1440:1080/);
  assert.match(filters, /scale=990:1080:flags=bilinear/);
  assert.match(filters, /setsar=4\/3/);
  assert.match(filters, /interlace=scan=tff/);
  const args = buildMasterArgs({ inputPath: "in.mov", outputPath: "out.m2t", presetId: "z1-ntsc", options: {}, probe: SDR_PROBE });
  assert.equal(args[args.indexOf("-b:v") + 1], "25M");
  assert.equal(args[args.indexOf("-g") + 1], "15");
  assert.ok(args.includes("mpegts"));
  assert.equal(args[args.indexOf("-profile:v") + 1], "main");
  assert.equal(args[args.indexOf("-level:v") + 1], "6");
});

test("SDR input is normalized explicitly and browser proxies are tagged Rec.709", () => {
  const fullRange = { streams: [{ codec_type: "video", color_range: "pc", color_space: "bt709", color_transfer: "bt709", color_primaries: "bt709" }] };
  const camera = buildVideoFilters("pd170-ntsc", {}, fullRange);
  assert.match(camera, /colorspace=all=bt709:iall=bt709:irange=pc/);
  assert.match(camera, /colorspace=all=smpte170m/);
  const proxy = buildSourcePreviewFilters(fullRange);
  assert.match(proxy, /setparams=range=limited:color_primaries=bt709/);
});

test("integer 60 fps is conformed to 59.94 without periodic frame drops", () => {
  const sixty = { streams: [{ codec_type: "video", width: 3840, height: 2160, avg_frame_rate: "60/1", r_frame_rate: "60/1", color_space: "bt709", color_transfer: "bt709", color_primaries: "bt709" }] };
  const filters = buildVideoFilters("z1-ntsc", {}, sixty);
  assert.match(filters, /setpts=PTS\*1001\/1000,fps=60000\/1001/);
  const args = buildMasterArgs({ inputPath: "in.mov", outputPath: "out.m2t", presetId: "z1-ntsc", options: {}, probe: sixty });
  assert.match(args[args.indexOf("-af") + 1], /^atempo=1000\/1001/);
});

test("SD widescreen includes the camera's electronic crop and vertical rescale", () => {
  const filters = buildVideoFilters("pd170-ntsc", { aspect: "16:9" }, SDR_PROBE);
  assert.match(filters, /scale=720:360:flags=bicubic,scale=720:480:flags=bicubic/);
  assert.match(filters, /setsar=32\/27/);
});

test("HDR sources are explicitly tone-mapped before the period grade", () => {
  const hdrProbe = { streams: [{ codec_type: "video", color_transfer: "smpte2084" }] };
  const filters = buildVideoFilters("z1-pal", {}, hdrProbe);
  assert.match(filters, /zscale=t=linear/);
  assert.match(filters, /tonemap=tonemap=hable/);
  assert.match(filters, /zscale=p=bt709/);
});

test("camera response includes optical envelope, knee, and chroma bandwidth", () => {
  const pd = buildVideoFilters("pd170-ntsc", { character: 100, grain: 50, gainDb: 0 }, SDR_PROBE);
  assert.match(pd, /gblur=sigma=0\.480:sigmaV=0\.240/);
  assert.match(pd, /curves=all=/);
  assert.match(pd, /smartblur=.*cr=/);
  assert.match(pd, /noise=c0s=/);
  const zero = buildVideoFilters("pd170-ntsc", { character: 0, grain: 0 }, SDR_PROBE);
  assert.doesNotMatch(zero, /gblur=/);
  assert.doesNotMatch(zero, /smartblur=/);
});

test("gain reduces detail enhancement and scales electronic noise", () => {
  const clean = buildVideoFilters("trv950-ntsc", { character: 100, grain: 50, gainDb: 0 }, SDR_PROBE);
  const gained = buildVideoFilters("trv950-ntsc", { character: 100, grain: 50, gainDb: 18 }, SDR_PROBE);
  const cleanSharp = Number(clean.match(/unsharp=5:3:([0-9.]+)/)[1]);
  const gainedSharp = Number(gained.match(/unsharp=5:3:([0-9.]+)/)[1]);
  assert.ok(gainedSharp < cleanSharp, `expected gain to soften detail (${gainedSharp} < ${cleanSharp})`);
  const cleanNoise = Number(clean.match(/noise=c0s=(\d+)/)[1]);
  const gainedNoise = Number(gained.match(/noise=c0s=(\d+)/)[1]);
  assert.ok(gainedNoise > cleanNoise, `expected gain to raise noise (${gainedNoise} > ${cleanNoise})`);
  assert.match(gained, /noise=c0s=\d+:c0f=u/);
});

test("Z1 detail path keeps sensor limit plus mild alias ring", () => {
  const filters = buildVideoFilters("z1-ntsc", { character: 100, gainDb: 0 }, SDR_PROBE);
  assert.match(filters, /scale=990:1080:flags=bilinear/);
  assert.match(filters, /gblur=sigma=/);
  assert.match(filters, /unsharp=3:3:0\.120/);
});

test("V1 classic look restores the first-release grade stack", () => {
  const filters = buildVideoFilters("pd170-ntsc", { lookMode: "v1", character: 70, grain: 35 }, SDR_PROBE);
  assert.match(filters, /eq=contrast=1\.0385/);
  assert.match(filters, /colorlevels=rimax=0\.9685/);
  assert.match(filters, /unsharp=5:5:0\.294/);
  assert.match(filters, /chromashift=cbh=-1:crh=1:edge=smear/);
  assert.match(filters, /noise=c0s=1:c0f=t\+u/);
  assert.doesNotMatch(filters, /gblur=/);
  assert.doesNotMatch(filters, /smartblur=/);
  assert.doesNotMatch(filters, /curves=all=/);
  // Format path stays modern.
  assert.match(filters, /interlace=scan=bff/);
  assert.match(filters, /format=yuv411p/);
  assert.match(filters, /colorspace=all=smpte170m/);
  assert.match(filters, /colorspace=all=bt709/);
});

test("Pure V1 recreates the original 1.0 filter graph", () => {
  const filters = buildVideoFilters("pd170-ntsc", {
    lookMode: "pure-v1",
    character: 70,
    grain: 35,
    aspect: "4:3",
    fit: "crop",
    lensMatch: true
  }, SDR_PROBE);
  assert.equal(filters, [
    "setrange=limited",
    "fps=60000/1001",
    "crop=iw*0.80247:ih*0.80247",
    "scale=w=640:h=480:force_original_aspect_ratio=increase:flags=lanczos",
    "crop=640:480",
    "scale=720:480:flags=bicubic",
    "setsar=8/9",
    "eq=contrast=1.0385:brightness=-0.0084:saturation=1.0560:gamma=0.9755",
    "colorlevels=rimax=0.9685:gimax=0.9685:bimax=0.9685",
    "unsharp=5:5:0.294:3:3:0",
    "chromashift=cbh=-1:crh=1:edge=smear",
    "noise=c0s=1:c0f=t+u:c1s=1:c1f=t:c2s=1:c2f=t",
    "interlace=scan=bff:lowpass=complex",
    "format=yuv411p"
  ].join(","));
  assert.doesNotMatch(filters, /colorspace=/);
  assert.doesNotMatch(filters, /gblur=/);
  assert.doesNotMatch(filters, /scale=990:1080/);
  const z1 = buildVideoFilters("z1-ntsc", { lookMode: "pure-v1", character: 70, grain: 35 }, SDR_PROBE);
  assert.doesNotMatch(z1, /scale=990:1080/);
  assert.match(z1, /scale=1440:1080:flags=bicubic/);
  const args = buildMasterArgs({
    inputPath: "in.mov",
    outputPath: "out.mov",
    presetId: "pd170-ntsc",
    options: { lookMode: "pure-v1", character: 70, grain: 35, audioPath: "clean" },
    probe: SDR_PROBE
  });
  assert.ok(!args.includes("-fps_mode"));
  assert.ok(!args.includes("-color_primaries"));
  assert.match(args[args.indexOf("-af") + 1], /highpass=f=70/);
});

test("playback copy bobs both fields and restores square pixels", () => {
  const args = buildShareArgs({ inputPath: "master.mov", outputPath: "share.mp4", presetId: "pd170-ntsc", aspect: "4:3" });
  const filters = args[args.indexOf("-vf") + 1];
  assert.match(filters, /bwdif=mode=send_field:parity=bff/);
  assert.match(filters, /scale=960:720/);
  assert.match(filters, /setsar=1/);
});

test("DVD release generation uses an interlaced DVD-Video MPEG-2 pass", () => {
  const args = buildDvdArgs({ inputPath: "master.mov", outputPath: "dvd.mpg", presetId: "pd170-ntsc", aspect: "4:3" });
  const filters = args[args.indexOf("-vf") + 1];
  assert.match(filters, /scale=720:480/);
  assert.match(filters, /interl=1/);
  assert.match(filters, /setsar=8\/9/);
  assert.equal(args[args.indexOf("-b:v") + 1], "5500k");
  assert.ok(args.includes("dvd"));
  assert.ok(args.includes("ac3"));
  const compressed = buildDvdArgs({ inputPath: "master.mov", outputPath: "dvd.mpg", presetId: "pd170-ntsc", quality: "compressed" });
  assert.equal(compressed[compressed.indexOf("-b:v") + 1], "3000k");
});

test("DVD web-rip copy collapses interlaced fields to period-typical 29.97p/25p", () => {
  const args = buildShareArgs({ inputPath: "dvd.mpg", outputPath: "rip.mp4", presetId: "pd170-ntsc", aspect: "4:3", dvd: true });
  const filters = args[args.indexOf("-vf") + 1];
  assert.match(filters, /bwdif=mode=send_frame/);
  assert.match(filters, /scale=960:720/);
});

test("source report catches insufficient field cadence and HDR", () => {
  const report = qualityReport({ streams: [{ codec_type: "video", width: 1920, height: 1080, avg_frame_rate: "30/1", color_transfer: "arib-std-b67" }] }, "z1-ntsc");
  assert.equal(report.find((check) => check.id === "cadence").status, "warn");
  assert.equal(report.find((check) => check.id === "range").status, "warn");
});

test("29.97i is recognized as 59.94-field temporal capture", () => {
  const report = qualityReport({ streams: [{ codec_type: "video", width: 720, height: 480, avg_frame_rate: "30000/1001", field_order: "bb", color_transfer: "bt709" }] }, "pd170-ntsc");
  const cadence = report.find((check) => check.id === "cadence");
  assert.equal(cadence.status, "good");
  assert.match(cadence.detail, /59\.94 distinct temporal fields/);
});

test("output names are filesystem-safe and delivery-aware", () => {
  assert.equal(outputName("My iPhone Clip (1).MOV", "pd170-ntsc", "share", true), "My-iPhone-Clip-1-pd170-ntsc-sample.mp4");
  assert.equal(outputName("clip.mov", "z1-pal", "master", false), "clip-z1-pal.m2t");
  assert.equal(outputName("clip.mov", "pd170-ntsc", "dvd", false), "clip-pd170-ntsc-dvd-release.mp4");
});

test("FFmpeg can execute representative DV and HDV master encodes", { timeout: 60_000 }, (t) => {
  const version = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
  if (version.status !== 0) return t.skip("FFmpeg is unavailable");
  const temp = mkdtempSync(path.join(tmpdir(), "tape-forge-test-"));
  try {
    const input = path.join(temp, "source.avi");
    const source = spawnSync("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=60000/1001:duration=1",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1",
      "-c:v", "mpeg4", "-q:v", "3", "-c:a", "pcm_s16le", input
    ], { encoding: "utf8" });
    assert.equal(source.status, 0, source.stderr);

    for (const presetId of ["pd170-ntsc", "z1-ntsc"]) {
      const extension = presetId.startsWith("pd") ? ".mov" : ".m2t";
      const output = path.join(temp, `${presetId}${extension}`);
      const args = buildMasterArgs({ inputPath: input, outputPath: output, presetId, options: { character: 100, grain: 50 }, probe: SDR_PROBE });
      const result = spawnSync("ffmpeg", ["-loglevel", "error", ...args], { encoding: "utf8", timeout: 45_000 });
      assert.equal(result.status, 0, `${presetId}: ${result.stderr}`);
      const inspect = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,profile,level,width,height,pix_fmt,field_order,color_space,color_transfer,color_primaries,chroma_location", "-of", "json", output], { encoding: "utf8" });
      assert.equal(inspect.status, 0, inspect.stderr);
      const stream = JSON.parse(inspect.stdout).streams[0];
      assert.equal(stream.codec_name, presetId.startsWith("pd") ? "dvvideo" : "mpeg2video");
      assert.equal(stream.width, presetId.startsWith("pd") ? 720 : 1440);
      assert.equal(stream.height, presetId.startsWith("pd") ? 480 : 1080);
      assert.equal(stream.color_space, presetId.startsWith("pd") ? "smpte170m" : "bt709");
      assert.equal(stream.chroma_location, presetId.startsWith("pd") ? "topleft" : "left");
      if (presetId.startsWith("z1")) {
        assert.equal(stream.profile, "Main");
        assert.equal(stream.level, 6);
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
