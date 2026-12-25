const state = {
  clips: [],
  pollTimer: null,
};

const els = {
  healthPill: document.getElementById("healthPill"),
  dropzone: document.getElementById("dropzone"),
  fileInput: document.getElementById("fileInput"),
  urlInput: document.getElementById("urlInput"),
  autoDetectOnImport: document.getElementById("autoDetectOnImport"),
  importUrlsBtn: document.getElementById("importUrlsBtn"),
  clipList: document.getElementById("clipList"),
  emptyState: document.getElementById("emptyState"),
  clipCountBadge: document.getElementById("clipCountBadge"),
  totalDurationBadge: document.getElementById("totalDurationBadge"),
  setAllAutoBtn: document.getElementById("setAllAutoBtn"),
  detectAllBtn: document.getElementById("detectAllBtn"),
  clearAllBtn: document.getElementById("clearAllBtn"),
  statusToast: document.getElementById("statusToast"),
  outputName: document.getElementById("outputName"),
  resolution: document.getElementById("resolution"),
  fps: document.getElementById("fps"),
  fitMode: document.getElementById("fitMode"),
  transition: document.getElementById("transition"),
  crossfadeField: document.getElementById("crossfadeField"),
  crossfadeSec: document.getElementById("crossfadeSec"),
  crossfadeVal: document.getElementById("crossfadeVal"),
  defaultAutoDur: document.getElementById("defaultAutoDur"),
  speedPreset: document.getElementById("speedPreset"),
  normalizeAudio: document.getElementById("normalizeAudio"),
  buildBtn: document.getElementById("buildBtn"),
  progressCard: document.getElementById("progressCard"),
  progressMessage: document.getElementById("progressMessage"),
  progressPercent: document.getElementById("progressPercent"),
  progressFill: document.getElementById("progressFill"),
  logBox: document.getElementById("logBox"),
  resultCard: document.getElementById("resultCard"),
  resultMeta: document.getElementById("resultMeta"),
  previewVideo: document.getElementById("previewVideo"),
  downloadLink: document.getElementById("downloadLink"),
  resultBreakdown: document.getElementById("resultBreakdown"),
};

function showToast(msg, type = "info") {
  els.statusToast.textContent = msg;
  els.statusToast.className = `toast ${type}`;
  els.statusToast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    els.statusToast.classList.add("hidden");
  }, 5500);
}

function defaultAutoDuration() {
  return Math.max(0.5, parseFloat(els.defaultAutoDur.value) || 4.0);
}

function addClipToState(clip) {
  const autoDur = Math.min(defaultAutoDuration(), clip.duration || defaultAutoDuration());
  const detected = clip.detected || null;
  state.clips.push({
    ...clip,
    mode: "auto",
    auto_duration: Number(autoDur.toFixed(1)),
    start: detected ? detected.start : 0,
    end: detected ? detected.end : Number(Math.min(clip.duration || autoDur, autoDur).toFixed(2)),
  });
}

function computeEstDuration() {
  let total = 0;
  for (const c of state.clips) {
    if (c.mode === "auto") {
      total += Math.min(c.auto_duration || 4, c.duration || 4);
    } else {
      const s = Math.max(0, Number(c.start) || 0);
      const e = Math.min(c.duration || s + 3, Number(c.end) || c.duration || s + 3);
      total += Math.max(0.2, e - s);
    }
  }
  if (els.transition.value === "crossfade" && state.clips.length > 1) {
    total -= (state.clips.length - 1) * (parseFloat(els.crossfadeSec.value) || 0.25);
  }
  return Math.max(0, total);
}

function updateSummary() {
  const n = state.clips.length;
  els.clipCountBadge.textContent = `${n} ${n === 1 ? "clip" : "clips"}`;
  els.totalDurationBadge.textContent = `Est. ${computeEstDuration().toFixed(1)}s`;
  els.buildBtn.disabled = n === 0;
}

function renderSparkline(clip) {
  const curve = clip.energy_curve || [];
  if (!curve.length || !clip.duration) return "";
  let s = clip.mode === "auto" && clip.detected ? clip.detected.start : clip.start;
  let e = clip.mode === "auto" && clip.detected ? clip.detected.end : clip.end;
  const startFrac = Math.max(0, Math.min(1, s / clip.duration));
  const endFrac = Math.max(startFrac, Math.min(1, e / clip.duration));

  const bars = curve
    .map((val, i) => {
      const pos = (i + 0.5) / curve.length;
      const selected = pos >= startFrac && pos <= endFrac;
      const h = Math.max(15, Math.round(val * 100));
      return `<div class="spark-bar ${selected ? "selected" : ""}" style="height:${h}%"></div>`;
    })
    .join("");
  return `<div class="sparkline" title="Audio/visual energy curve (pink = selected trim)">${bars}</div>`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderClips() {
  updateSummary();
  if (!state.clips.length) {
    els.clipList.innerHTML = "";
    els.clipList.appendChild(els.emptyState);
    return;
  }

  els.clipList.innerHTML = state.clips
    .map((c, idx) => {
      const thumb = c.thumbnail
        ? `<img class="thumb" src="${c.thumbnail}" alt="" />`
        : `<div class="thumb">9:16</div>`;

      const detectedText = c.detected
        ? `Best: ${c.detected.start.toFixed(2)}s–${c.detected.end.toFixed(2)}s (${c.detected.method})`
        : "Not scanned yet";

      const rangeControls =
        c.mode === "auto"
          ? `<label class="num-pill">Take <input type="number" data-action="auto-dur" data-idx="${idx}" min="0.5" max="${Math.max(1, c.duration)}" step="0.5" value="${c.auto_duration}" /> s</label>
             <button class="btn btn-ghost" data-action="detect" data-idx="${idx}">Find Best</button>`
          : `<label class="num-pill">Start <input type="number" data-action="start" data-idx="${idx}" min="0" max="${c.duration}" step="0.1" value="${c.start}" /> s</label>
             <label class="num-pill">End <input type="number" data-action="end" data-idx="${idx}" min="0.2" max="${c.duration}" step="0.1" value="${c.end}" /> s</label>`;

      return `
        <div class="clip-card">
          ${thumb}
          <div class="clip-body">
            <div class="clip-top">
              <div class="clip-index">${idx + 1}</div>
              <div class="clip-name" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
            </div>
            <div class="clip-meta">
              <span>${c.duration.toFixed(1)}s</span>
              <span>${c.width}×${c.height}</span>
              <span>${c.has_audio ? "Audio" : "Silent"}</span>
              <span>${detectedText}</span>
            </div>
            <div class="clip-controls">
              <div class="mode-toggle">
                <button class="${c.mode === "auto" ? "active" : ""}" data-action="mode" data-mode="auto" data-idx="${idx}">Auto</button>
                <button class="${c.mode === "manual" ? "active" : ""}" data-action="mode" data-mode="manual" data-idx="${idx}">Manual</button>
              </div>
              ${rangeControls}
            </div>
            ${renderSparkline(c)}
          </div>
          <div class="clip-side-actions">
            <button class="icon-btn" title="Move up" data-action="up" data-idx="${idx}" ${idx === 0 ? "disabled" : ""}>▲</button>
            <button class="icon-btn" title="Move down" data-action="down" data-idx="${idx}" ${idx === state.clips.length - 1 ? "disabled" : ""}>▼</button>
            <button class="icon-btn del" title="Remove clip" data-action="remove" data-idx="${idx}">✕</button>
          </div>
        </div>
      `;
    })
    .join("");
}

async function checkHealth() {
  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    if (data.ffmpeg_ok) {
      els.healthPill.textContent = "FFmpeg Ready";
      els.healthPill.className = "health-pill ok";
    } else {
      els.healthPill.textContent = "FFmpeg Missing";
      els.healthPill.className = "health-pill err";
    }
  } catch {
    els.healthPill.textContent = "Server Offline";
    els.healthPill.className = "health-pill err";
  }
}

async function uploadFiles(fileList) {
  if (!fileList || !fileList.length) return;
  const fd = new FormData();
  for (const f of fileList) fd.append("files", f);

  showToast(`Uploading ${fileList.length} clip(s)...`);
  try {
    const res = await fetch("/api/clips/upload", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Upload failed");
    for (const clip of data.added || []) addClipToState(clip);
    renderClips();
    if (data.errors && data.errors.length) {
      showToast(`Added ${data.added.length}, errors: ${data.errors.join("; ")}`, "error");
    } else {
      showToast(`Added ${data.added.length} clip(s)!`, "success");
    }
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function importUrls() {
  const urls = els.urlInput.value
    .split(/\r?\n/)
    .map((u) => u.trim())
    .filter(Boolean);
  if (!urls.length) {
    showToast("Paste at least one YouTube Shorts URL.", "error");
    return;
  }

  els.importUrlsBtn.disabled = true;
  els.importUrlsBtn.textContent = `Importing ${urls.length}...`;
  showToast(`Downloading ${urls.length} YouTube Short(s)...`);

  try {
    const res = await fetch("/api/clips/import-urls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        urls,
        auto_detect: els.autoDetectOnImport.checked,
        default_auto_duration: defaultAutoDuration(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Import failed");
    for (const clip of data.added || []) addClipToState(clip);
    els.urlInput.value = "";
    renderClips();
    if (data.errors && data.errors.length) {
      showToast(`Imported ${data.added.length}, failed: ${data.errors.length}`, "error");
    } else {
      showToast(`Imported ${data.added.length} Short(s)!`, "success");
    }
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    els.importUrlsBtn.disabled = false;
    els.importUrlsBtn.textContent = "Import Shorts";
  }
}

async function detectOne(idx) {
  const c = state.clips[idx];
  if (!c) return;
  try {
    const res = await fetch(`/api/clips/${c.id}/detect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duration: c.auto_duration || defaultAutoDuration() }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Detection failed");
    c.detected = data.detected;
    c.energy_curve = data.energy_curve;
    c.start = data.detected.start;
    c.end = data.detected.end;
    renderClips();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function buildMaster() {
  if (!state.clips.length) return;
  els.buildBtn.disabled = true;
  els.progressCard.classList.remove("hidden");
  els.resultCard.classList.add("hidden");
  els.progressFill.style.width = "2%";
  els.progressPercent.textContent = "2%";
  els.progressMessage.textContent = "Submitting build job...";
  els.logBox.textContent = "";

  const payload = {
    clips: state.clips.map((c) => ({
      clip_id: c.id,
      mode: c.mode,
      start: Number(c.start) || 0,
      end: c.mode === "manual" ? Number(c.end) || c.duration : null,
      auto_duration: Number(c.auto_duration) || defaultAutoDuration(),
    })),
    resolution: els.resolution.value,
    fps: Number(els.fps.value),
    fit_mode: els.fitMode.value,
    transition: els.transition.value,
    crossfade_sec: Number(els.crossfadeSec.value) || 0.25,
    normalize_audio: els.normalizeAudio.checked,
    speed_preset: els.speedPreset.value,
    output_name: els.outputName.value.trim() || "master_short",
  };

  try {
    const res = await fetch("/api/build", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Build failed to start");
    pollJob(data.job_id);
  } catch (err) {
    showToast(err.message, "error");
    els.buildBtn.disabled = false;
  }
}

function pollJob(jobId) {
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(async () => {
    try {
      const res = await fetch(`/api/jobs/${jobId}`);
      const job = await res.json();
      els.progressMessage.textContent = job.message || job.status;
      els.progressPercent.textContent = `${Math.round(job.progress || 0)}%`;
      els.progressFill.style.width = `${job.progress || 0}%`;
      els.logBox.textContent = (job.logs || []).join("\n");
      els.logBox.scrollTop = els.logBox.scrollHeight;

      if (job.status === "completed") {
        clearInterval(state.pollTimer);
        els.buildBtn.disabled = false;
        const info = job.output_info || {};
        els.resultMeta.textContent = `✓ Ready: ${info.duration}s • ${info.width}×${info.height} @ ${info.fps}fps • ${info.size_mb} MB`;
        els.previewVideo.src = `${job.output_url}?t=${Date.now()}`;
        els.downloadLink.href = `${job.output_url}/download`;
        els.downloadLink.setAttribute("download", job.output_file);
        els.resultBreakdown.innerHTML = (job.clip_results || [])
          .map(
            (r) =>
              `<div class="breakdown-item"><span>#${r.index} ${escapeHtml(r.title)}</span><span>${r.start.toFixed(2)}s–${r.end.toFixed(2)}s (${r.method})</span></div>`
          )
          .join("");
        els.resultCard.classList.remove("hidden");
        showToast("Master Short MP4 is ready to download!", "success");
      } else if (job.status === "failed") {
        clearInterval(state.pollTimer);
        els.buildBtn.disabled = false;
        showToast(`Build failed: ${job.error || "Unknown error"}`, "error");
      }
    } catch (err) {
      clearInterval(state.pollTimer);
      els.buildBtn.disabled = false;
      showToast(err.message, "error");
    }
  }, 600);
}

// Event bindings
els.dropzone.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", (e) => {
  uploadFiles(e.target.files);
  e.target.value = "";
});
els.dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.dropzone.classList.add("dragover");
});
els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("dragover"));
els.dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.dropzone.classList.remove("dragover");
  uploadFiles(e.dataTransfer.files);
});

els.importUrlsBtn.addEventListener("click", importUrls);
els.buildBtn.addEventListener("click", buildMaster);

els.transition.addEventListener("change", () => {
  els.crossfadeField.classList.toggle("hidden", els.transition.value !== "crossfade");
  updateSummary();
});
els.crossfadeSec.addEventListener("input", () => {
  els.crossfadeVal.textContent = els.crossfadeSec.value;
  updateSummary();
});

els.setAllAutoBtn.addEventListener("click", () => {
  const d = defaultAutoDuration();
  state.clips.forEach((c) => {
    c.mode = "auto";
    c.auto_duration = Math.min(d, c.duration || d);
  });
  renderClips();
});

els.detectAllBtn.addEventListener("click", async () => {
  if (!state.clips.length) return;
  showToast(`Scanning ${state.clips.length} clip(s) for best moments...`);
  for (let i = 0; i < state.clips.length; i++) {
    await detectOne(i);
  }
  showToast("Best-moment scan complete!", "success");
});

els.clearAllBtn.addEventListener("click", async () => {
  if (!state.clips.length) return;
  await fetch("/api/clips", { method: "DELETE" });
  state.clips = [];
  renderClips();
  showToast("Cleared all clips.");
});

els.clipList.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const idx = Number(btn.dataset.idx);
  const action = btn.dataset.action;

  if (action === "mode") {
    state.clips[idx].mode = btn.dataset.mode;
    renderClips();
  } else if (action === "detect") {
    btn.disabled = true;
    btn.textContent = "...";
    await detectOne(idx);
  } else if (action === "up" && idx > 0) {
    [state.clips[idx - 1], state.clips[idx]] = [state.clips[idx], state.clips[idx - 1]];
    renderClips();
  } else if (action === "down" && idx < state.clips.length - 1) {
    [state.clips[idx], state.clips[idx + 1]] = [state.clips[idx + 1], state.clips[idx]];
    renderClips();
  } else if (action === "remove") {
    const [removed] = state.clips.splice(idx, 1);
    renderClips();
    await fetch(`/api/clips/${removed.id}`, { method: "DELETE" });
  }
});

els.clipList.addEventListener("change", (e) => {
  const input = e.target.closest("input[data-action]");
  if (!input) return;
  const idx = Number(input.dataset.idx);
  const action = input.dataset.action;
  const val = parseFloat(input.value);
  if (Number.isNaN(val)) return;

  if (action === "auto-dur") {
    state.clips[idx].auto_duration = Math.max(0.5, val);
  } else if (action === "start") {
    state.clips[idx].start = Math.max(0, Math.min(state.clips[idx].duration, val));
  } else if (action === "end") {
    state.clips[idx].end = Math.max(0.2, Math.min(state.clips[idx].duration, val));
  }
  updateSummary();
});

checkHealth();
renderClips();
