const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  sessionId: null,
  presets: [],
  presetId: "pd170-ntsc",
  probe: null,
  reports: {},
  aspect: "4:3",
  fit: "crop",
  lookMode: "studio",
  converting: false,
  eventSource: null,
  compareOffset: 0,
  compareDuration: 0,
  sourcePreview: null,
  sourcePreviewReady: false,
  previewLoading: false,
  localObjectUrl: null,
  lastFile: null
};

/** Chromium-family browsers (Brave, Chrome, Edge, Opera) struggle with iPhone MOV/HEVC. */
function isChromiumLikeBrowser() {
  const ua = navigator.userAgent;
  if (/Firefox\//i.test(ua)) return false;
  if (/Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Brave/i.test(ua)) return false;
  return /Chrome|Chromium|Edg|OPR|Brave|CriOS|EdgiOS/i.test(ua);
}

const SKIP_PREVIEW_ON_UPLOAD = isChromiumLikeBrowser();

const els = {
  engineStatus: $("#engineStatus"),
  dropzone: $("#dropzone"),
  fileInput: $("#fileInput"),
  browseButton: $("#browseButton"),
  replaceButton: $("#replaceButton"),
  dropEmpty: $("#dropEmpty"),
  uploading: $("#uploading"),
  uploadName: $("#uploadName"),
  uploadBar: $("#uploadBar"),
  uploadPercent: $("#uploadPercent"),
  sourceLoaded: $("#sourceLoaded"),
  sourceVideo: $("#sourceVideo"),
  previewPlaceholder: $("#previewPlaceholder"),
  loadPreviewButton: $("#loadPreviewButton"),
  previewStatus: $("#previewStatus"),
  sourceName: $("#sourceName"),
  sourceSpec: $("#sourceSpec"),
  sourceCheck: $("#sourceCheck"),
  sourceScore: $("#sourceScore"),
  checks: $("#checks"),
  presetSelect: $("#presetSelect"),
  presetBadge: $("#presetBadge"),
  presetYear: $("#presetYear"),
  presetDescription: $("#presetDescription"),
  presetFacts: $("#presetFacts"),
  masterExtension: $("#masterExtension"),
  character: $("#character"),
  characterOut: $("#characterOut"),
  characterDetail: $("#characterDetail"),
  lookModelDetail: $("#lookModelDetail"),
  grain: $("#grain"),
  grainOut: $("#grainOut"),
  gainDb: $("#gainDb"),
  sourceFocal: $("#sourceFocal"),
  cameraZoom: $("#cameraZoom"),
  cameraZoomOut: $("#cameraZoomOut"),
  lensMatch: $("#lensMatch"),
  lensMatchDetail: $("#lensMatchDetail"),
  wideAdapterRow: $("#wideAdapterRow"),
  wideAdapterName: $("#wideAdapterName"),
  wideAdapter: $("#wideAdapter"),
  audioPath: $("#audioPath"),
  dvdQualityRow: $("#dvdQualityRow"),
  dvdQuality: $("#dvdQuality"),
  sampleButton: $("#sampleButton"),
  convertButton: $("#convertButton"),
  jobCard: $("#jobCard"),
  jobPhase: $("#jobPhase"),
  jobDetail: $("#jobDetail"),
  jobPercent: $("#jobPercent"),
  jobBar: $("#jobBar"),
  jobHead: $("#jobHead"),
  jobHint: $("#jobHint"),
  cancelButton: $("#cancelButton"),
  outputCard: $("#outputCard"),
  outputName: $("#outputName"),
  outputMeta: $("#outputMeta"),
  downloadButton: $("#downloadButton"),
  comparisonCard: $("#comparisonCard"),
  compareStage: $("#compareStage"),
  compareSource: $("#compareSource"),
  compareOutput: $("#compareOutput"),
  compareWipe: $("#compareWipe"),
  comparePlay: $("#comparePlay"),
  compareSeek: $("#compareSeek"),
  compareTime: $("#compareTime"),
  toast: $("#toast")
};

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => els.toast.classList.add("hidden"), 7000);
}

async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

function parseRate(value = "0/1") {
  const [a, b = 1] = String(value).split("/").map(Number);
  return b ? a / b : 0;
}

function formatBytes(bytes = 0) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / (1024 ** index)).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
}

function formatDuration(seconds = 0) {
  const total = Math.max(0, Math.round(Number(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}` : `${minutes}:${String(secs).padStart(2, "0")}`;
}

function currentPreset() {
  return state.presets.find((preset) => preset.id === state.presetId) || state.presets[0];
}

function setSegment(id, value) {
  $$(`#${id} button`).forEach((button) => button.classList.toggle("active", button.dataset.value === value));
}

function renderLensDetail() {
  const preset = currentPreset();
  if (!preset) return;
  const sourceFocal = Number(els.sourceFocal.value || 26);
  const zoom = Number(els.cameraZoom.value || 10) / 10;
  const adapter = els.wideAdapter.checked && preset.wideAdapter ? preset.wideAdapter.factor : 1;
  const target = preset.wideEquivalent * zoom * adapter;
  els.lensMatchDetail.textContent = `${sourceFocal} mm iPhone → ${target.toFixed(1)} mm equivalent view`;
}

function renderDeliveryDetail() {
  els.dvdQualityRow.classList.toggle("hidden", $("input[name=delivery]:checked").value !== "dvd");
}

function renderLookModel() {
  const pure = state.lookMode === "pure-v1";
  const v1Grade = state.lookMode === "v1";
  const legacy = pure || v1Grade;
  setSegment("lookSegment", state.lookMode);
  if (els.lookModelDetail) {
    els.lookModelDetail.textContent = pure
      ? "Full Tape Forge 1.0 path (color, fit, grade, audio)"
      : v1Grade
        ? "1.0 grade on the modern format path"
        : "Measurement-guided CCD response";
  }
  if (els.characterDetail) {
    els.characterDetail.textContent = pure
      ? "Original 1.0 strength (defaults snap to 70 / 35)"
      : v1Grade
        ? "V1 contrast, clip, edge and chromashift (tuned near 70)"
        : "Published/period-tested CCD color and detail behavior";
  }
  // Gain only shapes the studio noise/detail model.
  els.gainDb.disabled = legacy;
  els.gainDb.title = legacy ? "Camera gain applies to the Studio look model" : "";
  els.gainDb.closest(".control-row")?.classList.toggle("dimmed", legacy);
  // Pure V1 ignores zoom/adapter (1.0 FOV formula only).
  els.cameraZoom.disabled = pure;
  els.wideAdapter.disabled = pure;
  els.cameraZoom.closest(".slider-control")?.classList.toggle("dimmed", pure);
  els.wideAdapterRow?.classList.toggle("dimmed", pure);
  if (els.lensMatchDetail && pure) {
    const sourceFocal = Number(els.sourceFocal.value || 26);
    const preset = currentPreset();
    if (preset) {
      els.lensMatchDetail.textContent = `${sourceFocal} mm iPhone → ${preset.wideEquivalent} mm wide (Pure V1 FOV)`;
    }
  } else if (!pure) {
    renderLensDetail();
  }
}

function applyLookDefaults(lookMode) {
  if (lookMode === "pure-v1") {
    els.character.value = "70";
    els.grain.value = "35";
    els.characterOut.value = "70";
    els.grainOut.value = "35";
    els.character.style.setProperty("--range", "70%");
    els.grain.style.setProperty("--range", "35%");
  }
}

function renderPreset() {
  const preset = currentPreset();
  if (!preset) return;
  els.presetSelect.value = preset.id;
  els.presetBadge.textContent = preset.badge;
  els.presetYear.textContent = String(preset.year);
  els.presetDescription.textContent = preset.description;
  els.presetFacts.innerHTML = preset.facts.map((fact) => `<span>${fact}</span>`).join("");
  els.wideAdapterRow.classList.toggle("hidden", !preset.wideAdapter);
  if (preset.wideAdapter) els.wideAdapterName.textContent = preset.wideAdapter.name;
  else els.wideAdapter.checked = false;
  els.audioPath.value = preset.audioDefault || "clean";
  renderLensDetail();
  els.masterExtension.textContent = preset.family === "dv" ? ".MOV" : ".M2T";
  const hdv = preset.family === "hdv";
  state.aspect = preset.defaultAspect;
  $$("#aspectSegment button").forEach((button) => {
    button.disabled = hdv;
    button.title = hdv ? "HDV is a native 16:9 format" : "";
  });
  setSegment("aspectSegment", state.aspect);
  renderChecks();
}

function renderChecks() {
  const report = state.reports[state.presetId];
  if (!report) return;
  const good = report.filter((check) => check.status === "good").length;
  els.sourceScore.textContent = good === report.length ? "READY" : `${good}/${report.length} IDEAL`;
  els.checks.innerHTML = report.map((check) => `
    <div class="check ${check.status}">
      <i></i>
      <div><b>${check.label}</b><p>${check.detail}</p></div>
    </div>`).join("");
}

function revokeLocalObjectUrl() {
  if (state.localObjectUrl) {
    URL.revokeObjectURL(state.localObjectUrl);
    state.localObjectUrl = null;
  }
}

function showPreviewPlaceholder(message = "Not prepared") {
  els.sourceVideo.classList.add("preview-hidden");
  els.sourceVideo.removeAttribute("src");
  els.sourceVideo.load();
  els.previewPlaceholder.classList.remove("hidden");
  els.previewStatus.textContent = message;
  els.loadPreviewButton.disabled = state.previewLoading || !state.probe;
  els.loadPreviewButton.textContent = state.previewLoading ? "Preparing preview…" : "Load browser preview";
}

function showPreviewPlayer(src) {
  els.previewPlaceholder.classList.add("hidden");
  els.sourceVideo.classList.remove("preview-hidden");
  els.sourceVideo.src = src;
  els.sourceVideo.load();
}

function renderSource(name, probe, sourcePreview = null, { previewReady = false } = {}) {
  const video = probe.streams?.find((stream) => stream.codec_type === "video") || {};
  const fps = parseRate(video.avg_frame_rate || video.r_frame_rate);
  state.sourcePreview = sourcePreview;
  state.sourcePreviewReady = Boolean(previewReady || sourcePreview);
  els.sourceName.textContent = name;
  els.sourceSpec.textContent = [
    `${video.width || "?"} × ${video.height || "?"}`,
    fps ? `${fps.toFixed(2)} FPS` : null,
    String(video.codec_name || "video").toUpperCase(),
    formatDuration(probe.format?.duration),
    formatBytes(probe.format?.size),
    sourcePreview?.limited ? `PREVIEW: FIRST ${formatDuration(sourcePreview.duration)}` : null,
    !state.sourcePreviewReady && SKIP_PREVIEW_ON_UPLOAD ? "PREVIEW OPTIONAL" : null
  ].filter(Boolean).join(" · ");
  els.dropEmpty.classList.add("hidden");
  els.uploading.classList.add("hidden");
  els.sourceLoaded.classList.remove("hidden");
  els.sourceCheck.classList.remove("hidden");
  els.sampleButton.disabled = false;
  els.convertButton.disabled = false;

  if (state.sourcePreviewReady) {
    showPreviewPlayer(`/api/sessions/${state.sessionId}/source-preview?t=${Date.now()}`);
  } else if (state.localObjectUrl) {
    // Try the original file in-browser; Chromium often fails on HEVC MOV and we fall back.
    showPreviewPlayer(state.localObjectUrl);
    const onError = () => {
      els.sourceVideo.removeEventListener("error", onError);
      if (!state.sourcePreviewReady) {
        showPreviewPlaceholder(SKIP_PREVIEW_ON_UPLOAD
          ? "Original not playable here — load a browser-safe proxy when you want playback"
          : "Load a browser-safe proxy for on-page playback");
      }
    };
    els.sourceVideo.addEventListener("error", onError, { once: true });
  } else {
    showPreviewPlaceholder(SKIP_PREVIEW_ON_UPLOAD
      ? "Skipped on Brave/Chromium — convert without waiting, or load when needed"
      : "Browser preview not prepared");
  }
  renderChecks();
}

async function loadBrowserPreview({ silent = false } = {}) {
  if (!state.sessionId || !state.probe || state.previewLoading) return state.sourcePreviewReady;
  if (state.sourcePreviewReady) {
    showPreviewPlayer(`/api/sessions/${state.sessionId}/source-preview?t=${Date.now()}`);
    return true;
  }
  state.previewLoading = true;
  els.loadPreviewButton.disabled = true;
  els.loadPreviewButton.textContent = "Preparing preview…";
  els.previewStatus.textContent = "Building browser-safe H.264 proxy…";
  if (!silent) showToast("Preparing browser preview from the original file…");
  try {
    const body = await request(`/api/sessions/${state.sessionId}/source-preview`, { method: "POST" });
    state.sourcePreview = body.sourcePreview;
    state.sourcePreviewReady = true;
    revokeLocalObjectUrl();
    showPreviewPlayer(`/api/sessions/${state.sessionId}/source-preview?t=${Date.now()}`);
    const limited = body.sourcePreview?.limited
      ? ` · PREVIEW: FIRST ${formatDuration(body.sourcePreview.duration)}`
      : "";
    if (limited && !els.sourceSpec.textContent.includes("PREVIEW:")) {
      els.sourceSpec.textContent = `${els.sourceSpec.textContent.replace(/ · PREVIEW OPTIONAL/, "")}${limited}`;
    }
    if (!silent) showToast("Browser preview ready.");
    return true;
  } catch (error) {
    els.previewStatus.textContent = error.message || "Preview failed";
    els.loadPreviewButton.disabled = false;
    els.loadPreviewButton.textContent = "Retry browser preview";
    if (!silent) showToast(error.message || "Could not build browser preview");
    return false;
  } finally {
    state.previewLoading = false;
    if (!state.sourcePreviewReady) {
      els.loadPreviewButton.disabled = false;
      els.loadPreviewButton.textContent = "Load browser preview";
    }
  }
}

async function ensureSession() {
  if (state.sessionId) return state.sessionId;
  const session = await request("/api/sessions", { method: "POST" });
  state.sessionId = session.id;
  connectEvents();
  return state.sessionId;
}

function connectEvents() {
  state.eventSource?.close();
  state.eventSource = new EventSource(`/api/sessions/${state.sessionId}/events`);
  state.eventSource.addEventListener("progress", (event) => updateProgress(JSON.parse(event.data)));
  state.eventSource.addEventListener("complete", (event) => conversionComplete(JSON.parse(event.data)));
  state.eventSource.addEventListener("error", (event) => {
    if (!event.data) return;
    conversionError(JSON.parse(event.data).message || "Conversion failed");
  });
  state.eventSource.addEventListener("cancelled", () => conversionError("Conversion cancelled"));
}

function upload(file) {
  if (!file || state.converting) return;
  if (!file.type.startsWith("video/") && !/\.(mov|mp4|m4v|mts|m2t|avi|mkv)$/i.test(file.name)) {
    showToast("Choose a video file to continue.");
    return;
  }
  void (async () => {
    await ensureSession();
    els.dropEmpty.classList.add("hidden");
    els.sourceLoaded.classList.add("hidden");
    els.uploading.classList.remove("hidden");
    els.sourceCheck.classList.add("hidden");
    els.uploadName.textContent = file.name;
    els.uploadBar.style.width = "0%";
    els.uploadPercent.textContent = "0%";
    els.outputCard.classList.add("hidden");
    els.comparisonCard.classList.add("hidden");
    revokeLocalObjectUrl();
    state.lastFile = file;
    state.localObjectUrl = URL.createObjectURL(file);
    state.sourcePreview = null;
    state.sourcePreviewReady = false;

    const previewParam = SKIP_PREVIEW_ON_UPLOAD ? "0" : "1";
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/sessions/${state.sessionId}/input?name=${encodeURIComponent(file.name)}&preview=${previewParam}`);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.round((event.loaded / event.total) * 100);
      els.uploadBar.style.width = `${percent}%`;
      if (percent < 100) {
        els.uploadPercent.textContent = `${percent}%`;
      } else {
        els.uploadPercent.textContent = SKIP_PREVIEW_ON_UPLOAD ? "INSPECTING SOURCE…" : "PREPARING BROWSER PREVIEW…";
      }
    };
    xhr.onerror = () => uploadFailed("The local upload was interrupted");
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status < 200 || xhr.status >= 300) return uploadFailed(body.error || "Could not inspect this video");
      state.probe = body.probe;
      state.reports = body.reports || {};
      renderSource(body.originalName, body.probe, body.sourcePreview, {
        previewReady: Boolean(body.sourcePreviewReady || body.sourcePreview)
      });
    };
    xhr.send(file);
  })().catch((error) => uploadFailed(error.message));
}

function uploadFailed(message) {
  els.uploading.classList.add("hidden");
  els.dropEmpty.classList.remove("hidden");
  showToast(message);
}

function conversionPayload(sample) {
  return {
    presetId: state.presetId,
    delivery: $("input[name=delivery]:checked").value,
    aspect: state.aspect,
    fit: state.fit,
    lookMode: state.lookMode,
    character: Number(els.character.value),
    grain: Number(els.grain.value),
    gainDb: Number(els.gainDb.value),
    lensMatch: els.lensMatch.checked,
    sourceFocal: Number(els.sourceFocal.value),
    cameraZoom: Number(els.cameraZoom.value) / 10,
    wideAdapter: els.wideAdapter.checked,
    audioPath: els.audioPath.value,
    dvdQuality: els.dvdQuality.value,
    sample,
    startSeconds: sample ? Math.max(0, Number(els.sourceVideo.currentTime || 0)) : 0
  };
}

async function convert(sample = false) {
  if (!state.probe || state.converting) return;
  state.converting = true;
  els.sampleButton.disabled = true;
  els.convertButton.disabled = true;
  els.outputCard.classList.add("hidden");
  els.comparisonCard.classList.add("hidden");
  els.jobCard.classList.remove("hidden");
  els.cancelButton.classList.remove("hidden");
  els.jobPhase.textContent = "Preparing the deck";
  els.jobDetail.textContent = sample ? "Recording a five-second test from the current playhead." : "The real field and codec pipeline is running locally.";
  updateProgress({ progress: 0, phase: "Preparing" });
  els.jobCard.scrollIntoView({ behavior: "smooth", block: "center" });
  try {
    await request(`/api/sessions/${state.sessionId}/convert`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(conversionPayload(sample))
    });
  } catch (error) {
    conversionError(error.message);
  }
}

function updateProgress(data) {
  const progress = Math.max(0, Math.min(100, Number(data.progress || 0)));
  els.jobPhase.textContent = data.phase || "Recording";
  els.jobPercent.textContent = `${Math.round(progress)}%`;
  els.jobBar.style.width = `${progress}%`;
  els.jobHead.style.left = `calc(${progress}% - 3px)`;
}

function conversionComplete(data) {
  state.converting = false;
  els.sampleButton.disabled = false;
  els.convertButton.disabled = false;
  els.cancelButton.classList.add("hidden");
  updateProgress({ progress: 100, phase: "Transfer complete" });
  els.jobHint.textContent = "The period recording chain completed without leaving this computer.";
  const output = data.output;
  els.outputName.textContent = output.name;
  const deliveryLabel = output.delivery === "master" ? "Tape-native master" : output.delivery === "dvd" ? "DVD-release rip" : "Playback copy";
  els.outputMeta.textContent = `${deliveryLabel} · ${formatBytes(output.size)} · ready to review`;
  els.downloadButton.href = `/api/sessions/${state.sessionId}/output`;
  els.outputCard.classList.remove("hidden");
  loadComparison(output);
  els.outputCard.scrollIntoView({ behavior: "smooth", block: "center" });
}

function mediaMetadata(video) {
  if (video.readyState >= 1) return Promise.resolve();
  return new Promise((resolve, reject) => {
    video.addEventListener("loadedmetadata", resolve, { once: true });
    video.addEventListener("error", () => reject(new Error("The browser could not open a review stream")), { once: true });
  });
}

function pauseComparison() {
  els.compareSource.pause();
  els.compareOutput.pause();
  els.comparePlay.querySelector(".play-icon").classList.remove("hidden");
  els.comparePlay.querySelector(".pause-icon").classList.add("hidden");
}

function seekComparison(seconds) {
  const time = Math.max(0, Math.min(state.compareDuration || 0, Number(seconds) || 0));
  els.compareOutput.currentTime = time;
  els.compareSource.currentTime = state.compareOffset + time;
  const percent = state.compareDuration ? time / state.compareDuration * 100 : 0;
  els.compareSeek.value = String(Math.round(percent * 10));
  els.compareSeek.style.setProperty("--range", `${percent}%`);
  els.compareTime.textContent = `${formatDuration(time)} / ${formatDuration(state.compareDuration)}`;
}

async function loadComparison(output) {
  pauseComparison();
  state.compareOffset = Number(output.sourceOffset || 0);
  if (!state.sourcePreviewReady) {
    const ready = await loadBrowserPreview({ silent: true });
    if (!ready) {
      showToast("A/B review needs a browser source preview. Load it from the source panel, then reopen the comparison.");
      return;
    }
  }
  els.compareSource.src = `/api/sessions/${state.sessionId}/source-preview?t=${Date.now()}`;
  els.compareOutput.src = `/api/sessions/${state.sessionId}/review`;
  els.compareSource.load();
  els.compareOutput.load();
  try {
    await Promise.all([mediaMetadata(els.compareSource), mediaMetadata(els.compareOutput)]);
    state.compareDuration = Math.max(0, Math.min(
      Number(els.compareOutput.duration || 0),
      Number(els.compareSource.duration || 0) - state.compareOffset
    ));
    seekComparison(0);
    els.comparisonCard.classList.remove("hidden");
  } catch (error) {
    showToast(error.message);
  }
}

async function toggleComparison() {
  if (!els.compareOutput.paused) return pauseComparison();
  if (els.compareOutput.currentTime >= state.compareDuration - 0.05) seekComparison(0);
  els.compareSource.currentTime = state.compareOffset + els.compareOutput.currentTime;
  els.comparePlay.querySelector(".play-icon").classList.add("hidden");
  els.comparePlay.querySelector(".pause-icon").classList.remove("hidden");
  try {
    await Promise.all([els.compareSource.play(), els.compareOutput.play()]);
  } catch {
    pauseComparison();
  }
}

function conversionError(message) {
  state.converting = false;
  els.sampleButton.disabled = !state.probe;
  els.convertButton.disabled = !state.probe;
  els.cancelButton.classList.add("hidden");
  els.jobPhase.textContent = message === "Conversion cancelled" ? "Transfer cancelled" : "The deck stopped";
  els.jobDetail.textContent = message;
  els.jobHint.textContent = "Your source file is unchanged. Adjust the settings and try again.";
  showToast(message);
}

async function cancelConversion() {
  if (!state.converting) return;
  els.cancelButton.disabled = true;
  try {
    await request(`/api/sessions/${state.sessionId}/job`, { method: "DELETE" });
  } catch (error) {
    showToast(error.message);
  } finally {
    els.cancelButton.disabled = false;
  }
}

function bindEvents() {
  els.browseButton.addEventListener("click", (event) => { event.stopPropagation(); els.fileInput.click(); });
  els.replaceButton.addEventListener("click", () => els.fileInput.click());
  els.loadPreviewButton.addEventListener("click", (event) => {
    event.stopPropagation();
    void loadBrowserPreview();
  });
  els.dropzone.addEventListener("click", (event) => {
    if (!state.probe && !event.target.closest("button")) els.fileInput.click();
  });
  els.dropzone.addEventListener("keydown", (event) => {
    if (["Enter", " "].includes(event.key)) { event.preventDefault(); els.fileInput.click(); }
  });
  els.fileInput.addEventListener("change", () => upload(els.fileInput.files[0]));
  for (const eventName of ["dragenter", "dragover"]) {
    els.dropzone.addEventListener(eventName, (event) => { event.preventDefault(); els.dropzone.classList.add("dragover"); });
  }
  for (const eventName of ["dragleave", "drop"]) {
    els.dropzone.addEventListener(eventName, (event) => { event.preventDefault(); els.dropzone.classList.remove("dragover"); });
  }
  els.dropzone.addEventListener("drop", (event) => upload(event.dataTransfer.files[0]));
  els.presetSelect.addEventListener("change", () => { state.presetId = els.presetSelect.value; renderPreset(); });
  $$("#aspectSegment button").forEach((button) => button.addEventListener("click", () => {
    if (button.disabled) return;
    state.aspect = button.dataset.value;
    setSegment("aspectSegment", state.aspect);
  }));
  $$("#fitSegment button").forEach((button) => button.addEventListener("click", () => {
    state.fit = button.dataset.value;
    setSegment("fitSegment", state.fit);
  }));
  $$("#lookSegment button").forEach((button) => button.addEventListener("click", () => {
    state.lookMode = button.dataset.value;
    applyLookDefaults(state.lookMode);
    renderLookModel();
  }));
  for (const [input, output] of [[els.character, els.characterOut], [els.grain, els.grainOut]]) {
    const update = () => {
      output.value = input.value;
      input.style.setProperty("--range", `${input.value}%`);
    };
    input.addEventListener("input", update);
    update();
  }
  const updateZoom = () => {
    const percent = (Number(els.cameraZoom.value) - 10) / 30 * 100;
    els.cameraZoomOut.value = `${(Number(els.cameraZoom.value) / 10).toFixed(1)}×`;
    els.cameraZoom.style.setProperty("--range", `${percent}%`);
    renderLensDetail();
  };
  els.cameraZoom.addEventListener("input", updateZoom);
  els.sourceFocal.addEventListener("change", renderLensDetail);
  els.wideAdapter.addEventListener("change", renderLensDetail);
  updateZoom();
  $$('input[name="delivery"]').forEach((input) => input.addEventListener("change", () => {
    $$(".delivery-option").forEach((label) => label.classList.toggle("selected", label.contains($("input[name=delivery]:checked"))));
    renderDeliveryDetail();
  }));
  els.sampleButton.addEventListener("click", () => convert(true));
  els.convertButton.addEventListener("click", () => convert(false));
  els.cancelButton.addEventListener("click", cancelConversion);
  els.compareWipe.addEventListener("input", () => {
    els.compareStage.style.setProperty("--wipe", `${els.compareWipe.value}%`);
  });
  els.comparePlay.addEventListener("click", toggleComparison);
  els.compareSeek.addEventListener("input", () => {
    pauseComparison();
    seekComparison(Number(els.compareSeek.value) / 1000 * state.compareDuration);
  });
  els.compareOutput.addEventListener("timeupdate", () => {
    if (els.compareOutput.paused || !state.compareDuration) return;
    if (els.compareOutput.currentTime >= state.compareDuration) {
      seekComparison(state.compareDuration);
      pauseComparison();
      return;
    }
    const expectedSourceTime = state.compareOffset + els.compareOutput.currentTime;
    if (Math.abs(els.compareSource.currentTime - expectedSourceTime) > 0.12) els.compareSource.currentTime = expectedSourceTime;
    const percent = els.compareOutput.currentTime / state.compareDuration * 100;
    els.compareSeek.value = String(Math.round(percent * 10));
    els.compareSeek.style.setProperty("--range", `${percent}%`);
    els.compareTime.textContent = `${formatDuration(els.compareOutput.currentTime)} / ${formatDuration(state.compareDuration)}`;
  });
  els.compareOutput.addEventListener("ended", pauseComparison);
}

async function init() {
  bindEvents();
  renderLookModel();
  try {
    const health = await request("/api/health");
    state.presets = health.presets;
    els.presetSelect.innerHTML = health.presets.map((preset) => `<option value="${preset.id}">${preset.name} — ${preset.badge}</option>`).join("");
    renderPreset();
    if (!health.ffmpeg) throw new Error("FFmpeg was not found");
    els.engineStatus.classList.add("ready");
    els.engineStatus.querySelector("span").textContent = "Local engine ready";
    await ensureSession();
  } catch (error) {
    els.engineStatus.classList.add("error");
    els.engineStatus.querySelector("span").textContent = "Engine unavailable";
    showToast(`${error.message}. Install FFmpeg and restart Tape Forge.`);
  }
}

void init();
