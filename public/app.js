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
  converting: false,
  eventSource: null,
  compareOffset: 0,
  compareDuration: 0
};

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

function renderSource(name, probe, sourcePreview = null) {
  const video = probe.streams?.find((stream) => stream.codec_type === "video") || {};
  const fps = parseRate(video.avg_frame_rate || video.r_frame_rate);
  els.sourceName.textContent = name;
  els.sourceSpec.textContent = [
    `${video.width || "?"} × ${video.height || "?"}`,
    fps ? `${fps.toFixed(2)} FPS` : null,
    String(video.codec_name || "video").toUpperCase(),
    formatDuration(probe.format?.duration),
    formatBytes(probe.format?.size),
    sourcePreview?.limited ? `PREVIEW: FIRST ${formatDuration(sourcePreview.duration)}` : null
  ].filter(Boolean).join(" · ");
  els.dropEmpty.classList.add("hidden");
  els.uploading.classList.add("hidden");
  els.sourceLoaded.classList.remove("hidden");
  els.sourceCheck.classList.remove("hidden");
  els.sourceVideo.src = `/api/sessions/${state.sessionId}/source-preview`;
  els.sampleButton.disabled = false;
  els.convertButton.disabled = false;
  renderChecks();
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

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/sessions/${state.sessionId}/input?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.round((event.loaded / event.total) * 100);
      els.uploadBar.style.width = `${percent}%`;
      els.uploadPercent.textContent = percent < 100 ? `${percent}%` : "PREPARING BRAVE PREVIEW…";
    };
    xhr.onerror = () => uploadFailed("The local upload was interrupted");
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status < 200 || xhr.status >= 300) return uploadFailed(body.error || "Could not inspect this video");
      state.probe = body.probe;
      state.reports = body.reports || {};
      renderSource(body.originalName, body.probe, body.sourcePreview);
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
  els.compareSource.src = `/api/sessions/${state.sessionId}/source-preview`;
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
