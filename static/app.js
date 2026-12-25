const STORAGE_KEY = "shorts_master_backend_url";

const state = {
  clips: [],
  pollTimer: null,
  mode: "browser", // "backend" (FastAPI + FFmpeg + yt-dlp) | "browser" (100% client-side on Vercel/mobile)
  backendBase: (localStorage.getItem(STORAGE_KEY) || "").replace(/\/+$/, ""),
};

const els = {
  healthPill: document.getElementById("healthPill"),
  dropzone: document.getElementById("dropzone"),
  fileInput: document.getElementById("fileInput"),
  urlInput: document.getElementById("urlInput"),
  autoDetectOnImport: document.getElementById("autoDetectOnImport"),
  importUrlsBtn: document.getElementById("importUrlsBtn"),
  browserHint: document.getElementById("browserHint"),
  backendUrlInput: document.getElementById("backendUrlInput"),
  saveBackendBtn: document.getElementById("saveBackendBtn"),
  resetBackendBtn: document.getElementById("resetBackendBtn"),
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
  mobileBuildBtn: document.getElementById("mobileBuildBtn"),
  mobileClipCount: document.getElementById("mobileClipCount"),
  mobileEstDur: document.getElementById("mobileEstDur"),
  exportPanel: document.getElementById("exportPanel"),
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

function apiUrl(path) {
  return state.backendBase ? `${state.backendBase}${path}` : path;
}

function showToast(msg, type = "info") {
  els.statusToast.textContent = msg;
  els.statusToast.className = `toast ${type}`;
  els.statusToast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.statusToast.classList.add("hidden"), 5500);
}

function defaultAutoDuration() {
  return Math.max(0.5, parseFloat(els.defaultAutoDur.value) || 4.0);
}

function appendLog(line) {
  const stamp = new Date().toLocaleTimeString([], { hour12: false });
  els.logBox.textContent += (els.logBox.textContent ? "\n" : "") + `[${stamp}] ${line}`;
  els.logBox.scrollTop = els.logBox.scrollHeight;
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
  const est = computeEstDuration().toFixed(1);
  const label = `${n} ${n === 1 ? "clip" : "clips"}`;
  els.clipCountBadge.textContent = label;
  els.totalDurationBadge.textContent = `Est. ${est}s`;
  els.mobileClipCount.textContent = label;
  els.mobileEstDur.textContent = `Est. ${est}s`;
  els.buildBtn.disabled = n === 0;
  els.mobileBuildBtn.disabled = n === 0;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSparkline(clip) {
  const curve = clip.energy_curve || [];
  if (!curve.length || !clip.duration) return "";
  const s = clip.mode === "auto" && clip.detected ? clip.detected.start : clip.start;
  const e = clip.mode === "auto" && clip.detected ? clip.detected.end : clip.end;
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
  return `<div class="sparkline" title="Audio energy curve (pink = selected trim)">${bars}</div>`;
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
  els.backendUrlInput.value = state.backendBase;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2200);
    const res = await fetch(apiUrl("/api/health"), { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error("No backend");
    const data = await res.json();
    if (data.ffmpeg_ok) {
      state.mode = "backend";
      els.healthPill.textContent = "FFmpeg Engine";
      els.healthPill.className = "health-pill ok";
      els.browserHint.classList.add("hidden");
      return;
    }
  } catch {
    // Fall back seamlessly to Browser Engine mode (Vercel / mobile direct)
  }
  state.mode = "browser";
  els.healthPill.textContent = "Mobile Browser Mode";
  els.healthPill.className = "health-pill browser";
  els.browserHint.classList.remove("hidden");
}

// ============================================================
// Client-side Mobile Browser Engine (runs 100% on Vercel/phone)
// ============================================================
function inspectBrowserVideo(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 720;
      const height = video.videoHeight || 1280;
      const seekTo = Math.min(0.6, Math.max(0, duration * 0.2));
      video.currentTime = seekTo;

      video.onseeked = () => {
        let thumbnail = null;
        try {
          const canvas = document.createElement("canvas");
          canvas.width = 180;
          canvas.height = 320;
          const ctx = canvas.getContext("2d");
          const scale = Math.max(canvas.width / width, canvas.height / height);
          const sw = width * scale;
          const sh = height * scale;
          ctx.drawImage(video, (canvas.width - sw) / 2, (canvas.height - sh) / 2, sw, sh);
          thumbnail = canvas.toDataURL("image/jpeg", 0.72);
        } catch {
          thumbnail = null;
        }
        resolve({ url, duration: Number(duration.toFixed(2)), width, height, thumbnail });
      };
      video.onerror = () => resolve({ url, duration: Number(duration.toFixed(2)), width, height, thumbnail: null });
    };
    video.onerror = () => reject(new Error(`Could not read video: ${file.name}`));
  });
}

async function detectBrowserBestMoment(clip, targetDuration) {
  const clipDur = Math.max(0.2, clip.duration || 0);
  const target = Math.max(0.5, Math.min(targetDuration, clipDur));
  if (clipDur <= target + 0.15) {
    return {
      detected: { start: 0, end: Number(clipDur.toFixed(2)), duration: Number(clipDur.toFixed(2)), score: 1.0, method: "full-clip" },
      energy_curve: Array(12).fill(1),
    };
  }

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const buf = await clip.file.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(buf);
    await ctx.close();

    const stepSec = 0.25;
    const sr = audioBuf.sampleRate;
    const data = audioBuf.getChannelData(0);
    const binSize = Math.max(1, Math.floor(sr * stepSec));
    const bins = [];
    for (let i = 0; i < data.length; i += binSize) {
      let sum = 0;
      const end = Math.min(data.length, i + binSize);
      for (let j = i; j < end; j++) sum += data[j] * data[j];
      bins.push(Math.sqrt(sum / Math.max(1, end - i)));
    }
    const maxRms = Math.max(...bins, 0.0001);
    const norm = bins.map((v) => v / maxRms);
    const combined = norm.map((v, i) => {
      const prev = i > 0 ? norm[i - 1] : v;
      const onset = Math.max(0, v - prev);
      return 0.72 * v + 0.28 * onset;
    });

    const winBins = Math.max(1, Math.round(target / stepSec));
    let bestIdx = 0;
    let bestScore = -1;
    const minIdx = combined.length - winBins > 3 ? 1 : 0;
    for (let i = minIdx; i <= Math.max(minIdx, combined.length - winBins); i++) {
      const w = combined.slice(i, i + winBins);
      const avg = w.reduce((a, b) => a + b, 0) / w.length;
      const peak = Math.max(...w);
      const total = 0.65 * avg + 0.35 * peak;
      if (total > bestScore) {
        bestScore = total;
        bestIdx = i;
      }
    }

    const start = Number(Math.min(bestIdx * stepSec, Math.max(0, clipDur - target)).toFixed(2));
    const end = Number(Math.min(clipDur, start + target).toFixed(2));
    const curveLen = Math.min(48, combined.length);
    const stride = combined.length / curveLen;
    const curve = [];
    for (let i = 0; i < curveLen; i++) {
      const a = Math.floor(i * stride);
      const b = Math.max(a + 1, Math.floor((i + 1) * stride));
      curve.push(Number(Math.max(...combined.slice(a, b)).toFixed(3)));
    }
    return {
      detected: { start, end, duration: Number((end - start).toFixed(2)), score: Number(bestScore.toFixed(3)), method: "audio-energy" },
      energy_curve: curve,
    };
  } catch {
    const start = Number(Math.max(0, (clipDur - target) / 2).toFixed(2));
    return {
      detected: { start, end: Number((start + target).toFixed(2)), duration: Number(target.toFixed(2)), score: 0.5, method: "center-fallback" },
      energy_curve: Array(24).fill(0.5),
    };
  }
}

function drawFrameToCanvas(ctx, video, width, height, fitMode) {
  const vw = video.videoWidth || width;
  const vh = video.videoHeight || height;
  if (fitMode === "blur") {
    ctx.save();
    ctx.filter = "blur(18px) brightness(0.75)";
    const bgScale = Math.max(width / vw, height / vh);
    const bw = vw * bgScale;
    const bh = vh * bgScale;
    ctx.drawImage(video, (width - bw) / 2, (height - bh) / 2, bw, bh);
    ctx.restore();
    const fgScale = Math.min(width / vw, height / vh);
    const fw = vw * fgScale;
    const fh = vh * fgScale;
    ctx.drawImage(video, (width - fw) / 2, (height - fh) / 2, fw, fh);
  } else {
    const scale = Math.max(width / vw, height / vh);
    const sw = vw * scale;
    const sh = vh * scale;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(video, (width - sw) / 2, (height - sh) / 2, sw, sh);
  }
}

async function buildInBrowser() {
  const [width, height] = els.resolution.value.split("x").map(Number);
  const fps = Number(els.fps.value) || 30;
  const fitMode = els.fitMode.value;
  const outputBase = (els.outputName.value.trim() || "master_short").replace(/[^a-zA-Z0-9_-]+/g, "_");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  const mimeCandidates = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mimeType = mimeCandidates.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || "";
  if (!mimeType) {
    throw new Error("Your browser does not support video recording export. Try Chrome/Safari latest.");
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  const dest = audioCtx.createMediaStreamDestination();
  const canvasStream = canvas.captureStream(fps);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const chunks = [];
  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: width >= 1080 ? 5_000_000 : 2_800_000,
  });
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise((resolve) => (recorder.onstop = resolve));
  recorder.start(200);

  const breakdown = [];
  const total = state.clips.length;

  for (let i = 0; i < total; i++) {
    const c = state.clips[i];
    let start = Number(c.start) || 0;
    let end = Number(c.end) || c.duration;
    let method = "manual";

    if (c.mode === "auto") {
      els.progressMessage.textContent = `Scanning clip ${i + 1}/${total}...`;
      const res = await detectBrowserBestMoment(c, c.auto_duration || defaultAutoDuration());
      c.detected = res.detected;
      c.energy_curve = res.energy_curve;
      start = res.detected.start;
      end = res.detected.end;
      method = res.detected.method;
    }

    const dur = Math.max(0.2, Math.min(c.duration, end) - Math.max(0, start));
    els.progressMessage.textContent = `Stitching clip ${i + 1}/${total} (${dur.toFixed(1)}s)...`;
    els.progressPercent.textContent = `${Math.round(((i + 0.1) / total) * 90)}%`;
    els.progressFill.style.width = `${Math.round(((i + 0.1) / total) * 90)}%`;
    appendLog(`Clip ${i + 1}/${total} (${c.title}): ${start.toFixed(2)}s–${end.toFixed(2)}s (${method})`);

    await new Promise((resolve) => {
      const video = document.createElement("video");
      video.src = c.objectUrl;
      video.playsInline = true;
      video.crossOrigin = "anonymous";

      let sourceNode = null;
      let rafId = null;
      let done = false;

      const finish = () => {
        if (done) return;
        done = true;
        cancelAnimationFrame(rafId);
        video.pause();
        try {
          if (sourceNode) sourceNode.disconnect();
        } catch {}
        resolve();
      };

      const renderLoop = () => {
        if (done) return;
        drawFrameToCanvas(ctx, video, width, height, fitMode);
        if (video.currentTime >= end - 0.04 || video.ended) {
          finish();
          return;
        }
        rafId = requestAnimationFrame(renderLoop);
      };

      video.onloadedmetadata = () => {
        video.currentTime = start;
      };
      video.onseeked = async () => {
        try {
          sourceNode = audioCtx.createMediaElementSource(video);
          sourceNode.connect(dest);
        } catch {}
        await audioCtx.resume().catch(() => {});
        video.play().then(() => {
          renderLoop();
          setTimeout(finish, dur * 1000 + 400);
        }).catch(finish);
      };
      video.onerror = finish;
    });

    breakdown.push({ index: i + 1, title: c.title, start, end, method });
    els.progressPercent.textContent = `${Math.round(((i + 1) / total) * 95)}%`;
    els.progressFill.style.width = `${Math.round(((i + 1) / total) * 95)}%`;
  }

  recorder.stop();
  await stopped;
  await audioCtx.close().catch(() => {});

  const ext = mimeType.includes("mp4") ? "mp4" : "webm";
  const blob = new Blob(chunks, { type: mimeType });
  const blobUrl = URL.createObjectURL(blob);
  const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
  const outName = `${outputBase}.${ext}`;

  els.progressPercent.textContent = "100%";
  els.progressFill.style.width = "100%";
  els.progressMessage.textContent = `Master Short ready! (${sizeMb} MB)`;
  appendLog(`Done! Exported ${outName} (${sizeMb} MB, ${ext.toUpperCase()})`);

  els.resultMeta.textContent = `✓ Ready: ${width}×${height} @ ${fps}fps • ${sizeMb} MB (${ext.toUpperCase()})`;
  els.previewVideo.src = blobUrl;
  els.downloadLink.href = blobUrl;
  els.downloadLink.setAttribute("download", outName);
  els.downloadLink.textContent = `⬇ Download Master ${ext.toUpperCase()}`;
  els.resultBreakdown.innerHTML = breakdown
    .map((r) => `<div class="breakdown-item"><span>#${r.index} ${escapeHtml(r.title)}</span><span>${r.start.toFixed(2)}s–${r.end.toFixed(2)}s (${r.method})</span></div>`)
    .join("");
  els.resultCard.classList.remove("hidden");
  renderClips();
  showToast("Master Short is ready to download!", "success");
}

// ============================================================
// Unified Actions (Backend OR Mobile Browser)
// ============================================================
async function uploadFiles(fileList) {
  if (!fileList || !fileList.length) return;
  if (state.mode === "backend") {
    const fd = new FormData();
    for (const f of fileList) fd.append("files", f);
    showToast(`Uploading ${fileList.length} clip(s)...`);
    try {
      const res = await fetch(apiUrl("/api/clips/upload"), { method: "POST", body: fd });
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
    return;
  }

  // Browser mode
  showToast(`Loading ${fileList.length} video(s) on your device...`);
  let count = 0;
  for (const file of fileList) {
    try {
      const info = await inspectBrowserVideo(file);
      addClipToState({
        id: Math.random().toString(36).slice(2, 11),
        title: file.name.replace(/\.[^.]+$/, ""),
        source_type: "browser",
        file,
        objectUrl: info.url,
        duration: info.duration,
        width: info.width,
        height: info.height,
        has_audio: true,
        thumbnail: info.thumbnail,
        energy_curve: [],
        detected: null,
      });
      count++;
    } catch (err) {
      showToast(err.message, "error");
    }
  }
  renderClips();
  if (count) showToast(`Added ${count} clip(s) — ready to scan or trim!`, "success");
}

async function importUrls() {
  if (state.mode !== "backend") {
    showToast("YouTube URL downloading needs your local/Docker backend URL (open Optional settings above) or upload videos directly from your phone.", "error");
    document.getElementById("backendDetails").open = true;
    return;
  }
  const urls = els.urlInput.value
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(/https?:\/\/[^\s"'<>]+/i);
      return m ? m[0].trim() : line.trim();
    })
    .filter(Boolean);
  if (!urls.length) {
    showToast("Paste at least one YouTube Shorts URL.", "error");
    return;
  }
  els.importUrlsBtn.disabled = true;
  els.importUrlsBtn.textContent = `Importing ${urls.length}...`;
  showToast(`Downloading ${urls.length} YouTube Short(s)...`);

  try {
    const res = await fetch(apiUrl("/api/clips/import-urls"), {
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
    renderClips();

    const errs = data.errors || [];
    if (data.added && data.added.length > 0 && !errs.length) {
      els.urlInput.value = "";
      showToast(`Imported ${data.added.length} Short(s)!`, "success");
    } else if (errs.length) {
      const previewErr = errs.slice(0, 2).join(" | ");
      const more = errs.length > 2 ? ` (+${errs.length - 2} more)` : "";
      showToast(
        `Imported ${data.added?.length || 0}/${urls.length}. Reason: ${previewErr}${more}`,
        "error"
      );
      if (data.added && data.added.length > 0) {
        els.urlInput.value = "";
      }
    } else {
      showToast("Imported 0 Shorts. Check that your URLs are valid and public.", "error");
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
  if (state.mode === "browser") {
    const res = await detectBrowserBestMoment(c, c.auto_duration || defaultAutoDuration());
    c.detected = res.detected;
    c.energy_curve = res.energy_curve;
    c.start = res.detected.start;
    c.end = res.detected.end;
    renderClips();
    return;
  }
  try {
    const res = await fetch(apiUrl(`/api/clips/${c.id}/detect`), {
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
  els.mobileBuildBtn.disabled = true;
  els.progressCard.classList.remove("hidden");
  els.resultCard.classList.add("hidden");
  els.progressFill.style.width = "3%";
  els.progressPercent.textContent = "3%";
  els.progressMessage.textContent = "Starting build...";
  els.logBox.textContent = "";
  els.exportPanel.scrollIntoView({ behavior: "smooth", block: "start" });

  if (state.mode === "browser") {
    try {
      await buildInBrowser();
    } catch (err) {
      showToast(`Build failed: ${err.message}`, "error");
      appendLog(`ERROR: ${err.message}`);
    } finally {
      els.buildBtn.disabled = false;
      els.mobileBuildBtn.disabled = false;
    }
    return;
  }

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
    const res = await fetch(apiUrl("/api/build"), {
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
    els.mobileBuildBtn.disabled = false;
  }
}

function pollJob(jobId) {
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(async () => {
    try {
      const res = await fetch(apiUrl(`/api/jobs/${jobId}`));
      const job = await res.json();
      els.progressMessage.textContent = job.message || job.status;
      els.progressPercent.textContent = `${Math.round(job.progress || 0)}%`;
      els.progressFill.style.width = `${job.progress || 0}%`;
      els.logBox.textContent = (job.logs || []).join("\n");
      els.logBox.scrollTop = els.logBox.scrollHeight;

      if (job.status === "completed") {
        clearInterval(state.pollTimer);
        els.buildBtn.disabled = false;
        els.mobileBuildBtn.disabled = false;
        const info = job.output_info || {};
        els.resultMeta.textContent = `✓ Ready: ${info.duration}s • ${info.width}×${info.height} @ ${info.fps}fps • ${info.size_mb} MB`;
        els.previewVideo.src = apiUrl(`${job.output_url}?t=${Date.now()}`);
        els.downloadLink.href = apiUrl(`${job.output_url}/download`);
        els.downloadLink.setAttribute("download", job.output_file);
        els.downloadLink.textContent = "⬇ Download Master MP4";
        els.resultBreakdown.innerHTML = (job.clip_results || [])
          .map((r) => `<div class="breakdown-item"><span>#${r.index} ${escapeHtml(r.title)}</span><span>${r.start.toFixed(2)}s–${r.end.toFixed(2)}s (${r.method})</span></div>`)
          .join("");
        els.resultCard.classList.remove("hidden");
        showToast("Master Short MP4 is ready to download!", "success");
      } else if (job.status === "failed") {
        clearInterval(state.pollTimer);
        els.buildBtn.disabled = false;
        els.mobileBuildBtn.disabled = false;
        showToast(`Build failed: ${job.error || "Unknown error"}`, "error");
      }
    } catch (err) {
      clearInterval(state.pollTimer);
      els.buildBtn.disabled = false;
      els.mobileBuildBtn.disabled = false;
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
els.mobileBuildBtn.addEventListener("click", buildMaster);

els.saveBackendBtn.addEventListener("click", async () => {
  const val = els.backendUrlInput.value.trim().replace(/\/+$/, "");
  state.backendBase = val;
  if (val) localStorage.setItem(STORAGE_KEY, val);
  else localStorage.removeItem(STORAGE_KEY);
  await checkHealth();
  showToast(state.mode === "backend" ? "Connected to FFmpeg backend!" : "Could not reach backend URL — staying in Mobile Browser Mode.", state.mode === "backend" ? "success" : "error");
});

els.resetBackendBtn.addEventListener("click", async () => {
  state.backendBase = "";
  localStorage.removeItem(STORAGE_KEY);
  els.backendUrlInput.value = "";
  await checkHealth();
  showToast("Reset backend URL.");
});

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
  for (let i = 0; i < state.clips.length; i++) await detectOne(i);
  showToast("Best-moment scan complete!", "success");
});

els.clearAllBtn.addEventListener("click", async () => {
  if (!state.clips.length) return;
  if (state.mode === "backend") await fetch(apiUrl("/api/clips"), { method: "DELETE" });
  else state.clips.forEach((c) => c.objectUrl && URL.revokeObjectURL(c.objectUrl));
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
    if (removed.objectUrl) URL.revokeObjectURL(removed.objectUrl);
    renderClips();
    if (state.mode === "backend") await fetch(apiUrl(`/api/clips/${removed.id}`), { method: "DELETE" });
  }
});

els.clipList.addEventListener("change", (e) => {
  const input = e.target.closest("input[data-action]");
  if (!input) return;
  const idx = Number(input.dataset.idx);
  const action = input.dataset.action;
  const val = parseFloat(input.value);
  if (Number.isNaN(val)) return;

  if (action === "auto-dur") state.clips[idx].auto_duration = Math.max(0.5, val);
  else if (action === "start") state.clips[idx].start = Math.max(0, Math.min(state.clips[idx].duration, val));
  else if (action === "end") state.clips[idx].end = Math.max(0.2, Math.min(state.clips[idx].duration, val));
  updateSummary();
});

checkHealth();
renderClips();

// ============================================================
// Post-Export Basic Overlay Editor (Text, Labels, Blank Box, Stickers)
// ============================================================
const editor = {
  openBtn: document.getElementById("openEditorBtn"),
  closeBtn: document.getElementById("closeEditorBtn"),
  panel: document.getElementById("editorPanel"),
  video: document.getElementById("editorVideo"),
  stage: document.getElementById("editorStage"),
  layer: document.getElementById("overlayLayer"),
  addTextBtn: document.getElementById("addTextBtn"),
  addLabelBtn: document.getElementById("addLabelBtn"),
  addBlankBtn: document.getElementById("addBlankBtn"),
  addStickerBtn: document.getElementById("addStickerBtn"),
  stickerPicker: document.getElementById("stickerPicker"),
  inspector: document.getElementById("overlayInspector"),
  inspTitle: document.getElementById("inspectorTitle"),
  deleteBtn: document.getElementById("deleteOverlayBtn"),
  inspTextField: document.getElementById("inspTextField"),
  inspText: document.getElementById("inspText"),
  inspSizeField: document.getElementById("inspSizeField"),
  inspSize: document.getElementById("inspSize"),
  inspSizeVal: document.getElementById("inspSizeVal"),
  inspOpacity: document.getElementById("inspOpacity"),
  inspOpacityVal: document.getElementById("inspOpacityVal"),
  inspBoxSizeRow: document.getElementById("inspBoxSizeRow"),
  inspWidth: document.getElementById("inspWidth"),
  inspWidthVal: document.getElementById("inspWidthVal"),
  inspHeight: document.getElementById("inspHeight"),
  inspHeightVal: document.getElementById("inspHeightVal"),
  inspColorField: document.getElementById("inspColorField"),
  inspColor: document.getElementById("inspColor"),
  inspBgField: document.getElementById("inspBgField"),
  inspBg: document.getElementById("inspBg"),
  inspStart: document.getElementById("inspStart"),
  inspEnd: document.getElementById("inspEnd"),
  exportBtn: document.getElementById("exportEditedBtn"),
  progressCard: document.getElementById("editProgressCard"),
  progressMsg: document.getElementById("editProgressMsg"),
  progressPct: document.getElementById("editProgressPct"),
  progressFill: document.getElementById("editProgressFill"),
  downloadLink: document.getElementById("editedDownloadLink"),
  items: [],
  selectedId: null,
  duration: 10,
};

function getSelectedOverlay() {
  return editor.items.find((o) => o.id === editor.selectedId) || null;
}

function addOverlay(type, extra = {}) {
  const dur = Math.max(1, Number((editor.video.duration || editor.duration || 10).toFixed(1)));
  editor.duration = dur;
  const item = {
    id: "ov_" + Math.random().toString(36).slice(2, 9),
    type, // "text" | "label" | "blank" | "sticker"
    x: 0.5,
    y: type === "label" ? 0.16 : 0.5,
    text: type === "text" ? "Your Text" : type === "label" ? "WATCH THIS" : extra.sticker || "🔥",
    size: type === "sticker" ? 54 : type === "label" ? 22 : 28,
    width: 0.5,
    height: 0.11,
    color: "#ffffff",
    bg: type === "blank" ? "#000000" : "#ff3b5c",
    opacity: type === "blank" ? 0.92 : 1,
    start: 0,
    end: dur,
    ...extra,
  };
  editor.items.push(item);
  editor.selectedId = item.id;
  syncInspector();
  renderOverlays();
}

function syncInspector() {
  const o = getSelectedOverlay();
  if (!o) {
    editor.inspector.classList.add("hidden");
    return;
  }
  editor.inspector.classList.remove("hidden");
  const names = { text: "Text", label: "Label", blank: "Blank Box", sticker: "Sticker" };
  editor.inspTitle.textContent = names[o.type] || "Overlay";

  editor.inspTextField.classList.toggle("hidden", o.type === "blank" || o.type === "sticker");
  editor.inspSizeField.classList.toggle("hidden", o.type === "blank");
  editor.inspBoxSizeRow.classList.toggle("hidden", o.type !== "blank");
  editor.inspColorField.classList.toggle("hidden", o.type === "blank" || o.type === "sticker");
  editor.inspBgField.classList.toggle("hidden", o.type === "text" || o.type === "sticker");

  editor.inspText.value = o.text;
  editor.inspSize.value = o.size;
  editor.inspSizeVal.textContent = o.size;
  editor.inspOpacity.value = Math.round(o.opacity * 100);
  editor.inspOpacityVal.textContent = Math.round(o.opacity * 100);
  editor.inspWidth.value = Math.round(o.width * 100);
  editor.inspWidthVal.textContent = Math.round(o.width * 100);
  editor.inspHeight.value = Math.round(o.height * 100);
  editor.inspHeightVal.textContent = Math.round(o.height * 100);
  editor.inspColor.value = o.color;
  editor.inspBg.value = o.bg;
  editor.inspStart.value = o.start;
  editor.inspEnd.value = o.end;
}

function renderOverlays() {
  const stageW = editor.stage.clientWidth || 290;
  const scale = stageW / 360;
  const curT = editor.video.currentTime || 0;
  const checkingTime = !editor.video.paused;

  editor.layer.innerHTML = "";
  for (const o of editor.items) {
    if (checkingTime && (curT < o.start || curT > o.end)) continue;

    const el = document.createElement("div");
    el.className = `ov-item ov-${o.type}` + (o.id === editor.selectedId ? " selected" : "");
    el.style.left = `${o.x * 100}%`;
    el.style.top = `${o.y * 100}%`;
    el.style.opacity = String(o.opacity);

    if (o.type === "blank") {
      el.style.width = `${o.width * 100}%`;
      el.style.height = `${o.height * 100}%`;
      el.style.background = o.bg;
    } else if (o.type === "label") {
      el.textContent = o.text;
      el.style.fontSize = `${Math.max(10, Math.round(o.size * scale))}px`;
      el.style.color = o.color;
      el.style.background = o.bg;
    } else if (o.type === "text") {
      el.textContent = o.text;
      el.style.fontSize = `${Math.max(10, Math.round(o.size * scale))}px`;
      el.style.color = o.color;
    } else if (o.type === "sticker") {
      el.textContent = o.text;
      el.style.fontSize = `${Math.max(16, Math.round(o.size * scale))}px`;
    }

    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      editor.selectedId = o.id;
      syncInspector();
      renderOverlays();

      const rect = editor.stage.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = o.x;
      const origY = o.y;

      const onMove = (ev) => {
        const dx = (ev.clientX - startX) / rect.width;
        const dy = (ev.clientY - startY) / rect.height;
        o.x = Math.max(0.05, Math.min(0.95, origX + dx));
        o.y = Math.max(0.04, Math.min(0.96, origY + dy));
        const live = editor.layer.querySelector(".ov-item.selected");
        if (live) {
          live.style.left = `${o.x * 100}%`;
          live.style.top = `${o.y * 100}%`;
        }
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    editor.layer.appendChild(el);
  }
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawOverlaysOnCanvas(ctx, width, height, currentTime) {
  const fontScale = width / 360;
  for (const o of editor.items) {
    if (currentTime < o.start || currentTime > o.end) continue;
    ctx.save();
    ctx.globalAlpha = o.opacity;
    const cx = o.x * width;
    const cy = o.y * height;

    if (o.type === "blank") {
      const bw = o.width * width;
      const bh = o.height * height;
      ctx.fillStyle = o.bg;
      drawRoundedRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, 12 * fontScale);
      ctx.fill();
    } else if (o.type === "label") {
      const fs = Math.round(o.size * fontScale);
      ctx.font = `800 ${fs}px Inter, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const metrics = ctx.measureText(o.text || "");
      const padX = 14 * fontScale;
      const padY = 8 * fontScale;
      const bw = metrics.width + padX * 2;
      const bh = fs + padY * 2;
      ctx.fillStyle = o.bg;
      drawRoundedRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, 10 * fontScale);
      ctx.fill();
      ctx.fillStyle = o.color;
      ctx.fillText(o.text || "", cx, cy + fs * 0.04);
    } else if (o.type === "text") {
      const fs = Math.round(o.size * fontScale);
      ctx.font = `800 ${fs}px Inter, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0,0,0,0.85)";
      ctx.shadowBlur = 10 * fontScale;
      ctx.shadowOffsetY = 2 * fontScale;
      ctx.fillStyle = o.color;
      ctx.fillText(o.text || "", cx, cy);
    } else if (o.type === "sticker") {
      const fs = Math.round(o.size * fontScale);
      ctx.font = `${fs}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(o.text || "", cx, cy);
    }
    ctx.restore();
  }
}

async function exportEditedVideo() {
  if (!editor.video.src) return;
  editor.exportBtn.disabled = true;
  editor.progressCard.classList.remove("hidden");
  editor.downloadLink.classList.add("hidden");
  editor.progressFill.style.width = "2%";
  editor.progressPct.textContent = "2%";
  editor.progressMsg.textContent = "Preparing edited video...";

  const v = document.createElement("video");
  v.src = editor.video.src;
  v.crossOrigin = "anonymous";
  v.playsInline = true;

  await new Promise((resolve, reject) => {
    v.onloadedmetadata = resolve;
    v.onerror = () => reject(new Error("Could not load master video for editing."));
  });

  const [width, height] = els.resolution.value.split("x").map(Number);
  const fps = Number(els.fps.value) || 30;
  const dur = Math.max(0.5, v.duration || editor.duration);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  const mimeCandidates = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mimeType = mimeCandidates.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || "";
  if (!mimeType) {
    editor.exportBtn.disabled = false;
    throw new Error("Video recording export is not supported in this browser.");
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  const dest = audioCtx.createMediaStreamDestination();
  let sourceNode = null;
  try {
    sourceNode = audioCtx.createMediaElementSource(v);
    sourceNode.connect(dest);
  } catch {}

  const canvasStream = canvas.captureStream(fps);
  const combined = new MediaStream([...canvasStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const chunks = [];
  const recorder = new MediaRecorder(combined, {
    mimeType,
    videoBitsPerSecond: width >= 1080 ? 5_000_000 : 2_800_000,
  });
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise((resolve) => (recorder.onstop = resolve));

  recorder.start(200);
  await audioCtx.resume().catch(() => {});
  v.currentTime = 0;

  await new Promise((resolve) => {
    let rafId = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(rafId);
      v.pause();
      try {
        if (sourceNode) sourceNode.disconnect();
      } catch {}
      resolve();
    };
    const tick = () => {
      if (done) return;
      drawFrameToCanvas(ctx, v, width, height, "crop");
      drawOverlaysOnCanvas(ctx, width, height, v.currentTime || 0);
      const pct = Math.min(99, Math.round(((v.currentTime || 0) / dur) * 100));
      editor.progressFill.style.width = `${pct}%`;
      editor.progressPct.textContent = `${pct}%`;
      editor.progressMsg.textContent = `Rendering overlays... (${(v.currentTime || 0).toFixed(1)}s / ${dur.toFixed(1)}s)`;
      if (v.ended || (v.currentTime || 0) >= dur - 0.03) {
        finish();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    v.play().then(() => {
      tick();
      setTimeout(finish, dur * 1000 + 800);
    }).catch(finish);
  });

  recorder.stop();
  await stopped;
  await audioCtx.close().catch(() => {});

  const ext = mimeType.includes("mp4") ? "mp4" : "webm";
  const blob = new Blob(chunks, { type: mimeType });
  const url = URL.createObjectURL(blob);
  const baseName = (els.outputName.value.trim() || "master_short").replace(/[^a-zA-Z0-9_-]+/g, "_");
  const outName = `${baseName}_edited.${ext}`;

  editor.progressFill.style.width = "100%";
  editor.progressPct.textContent = "100%";
  editor.progressMsg.textContent = `Edited video ready! (${(blob.size / (1024 * 1024)).toFixed(2)} MB)`;
  editor.downloadLink.href = url;
  editor.downloadLink.setAttribute("download", outName);
  editor.downloadLink.textContent = `⬇ Download Edited ${ext.toUpperCase()}`;
  editor.downloadLink.classList.remove("hidden");
  els.previewVideo.src = url;
  editor.exportBtn.disabled = false;
  showToast("Edited video with overlays is ready!", "success");
}

editor.openBtn.addEventListener("click", () => {
  if (!els.previewVideo.src) return;
  editor.video.src = els.previewVideo.src;
  editor.video.onloadedmetadata = () => {
    editor.duration = Math.max(1, Number((editor.video.duration || 10).toFixed(1)));
  };
  editor.panel.classList.remove("hidden");
  editor.panel.scrollIntoView({ behavior: "smooth", block: "start" });
});

editor.closeBtn.addEventListener("click", () => {
  editor.panel.classList.add("hidden");
  editor.video.pause();
});

editor.video.addEventListener("timeupdate", renderOverlays);
editor.video.addEventListener("pause", renderOverlays);
editor.addTextBtn.addEventListener("click", () => addOverlay("text"));
editor.addLabelBtn.addEventListener("click", () => addOverlay("label"));
editor.addBlankBtn.addEventListener("click", () => addOverlay("blank"));
editor.addStickerBtn.addEventListener("click", () => editor.stickerPicker.classList.toggle("hidden"));
editor.stickerPicker.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-sticker]");
  if (!btn) return;
  addOverlay("sticker", { sticker: btn.dataset.sticker });
  editor.stickerPicker.classList.add("hidden");
});

editor.deleteBtn.addEventListener("click", () => {
  editor.items = editor.items.filter((o) => o.id !== editor.selectedId);
  editor.selectedId = null;
  syncInspector();
  renderOverlays();
});

editor.inspText.addEventListener("input", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.text = editor.inspText.value;
  renderOverlays();
});
editor.inspSize.addEventListener("input", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.size = Number(editor.inspSize.value);
  editor.inspSizeVal.textContent = o.size;
  renderOverlays();
});
editor.inspOpacity.addEventListener("input", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.opacity = Number(editor.inspOpacity.value) / 100;
  editor.inspOpacityVal.textContent = editor.inspOpacity.value;
  renderOverlays();
});
editor.inspWidth.addEventListener("input", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.width = Number(editor.inspWidth.value) / 100;
  editor.inspWidthVal.textContent = editor.inspWidth.value;
  renderOverlays();
});
editor.inspHeight.addEventListener("input", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.height = Number(editor.inspHeight.value) / 100;
  editor.inspHeightVal.textContent = editor.inspHeight.value;
  renderOverlays();
});
editor.inspColor.addEventListener("input", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.color = editor.inspColor.value;
  renderOverlays();
});
editor.inspBg.addEventListener("input", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.bg = editor.inspBg.value;
  renderOverlays();
});
editor.inspStart.addEventListener("change", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.start = Math.max(0, Number(editor.inspStart.value) || 0);
});
editor.inspEnd.addEventListener("change", () => {
  const o = getSelectedOverlay();
  if (!o) return;
  o.end = Math.max(o.start + 0.2, Number(editor.inspEnd.value) || editor.duration);
});
editor.exportBtn.addEventListener("click", () => {
  exportEditedVideo().catch((err) => {
    editor.exportBtn.disabled = false;
    showToast(err.message, "error");
  });
});
