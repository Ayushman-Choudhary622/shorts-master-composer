from __future__ import annotations

import os
import re
import shutil
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Dict, List, Literal, Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .detector import detect_best_moment
from .jobs import jobs
from .media import (
    concat_segments,
    download_youtube_short,
    extract_thumbnail,
    get_ffmpeg_exe,
    normalize_segment,
    probe_media,
)

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"
WORK_DIR = BASE_DIR / "work"
UPLOADS_DIR = WORK_DIR / "uploads"
SEGMENTS_DIR = WORK_DIR / "segments"
OUTPUTS_DIR = WORK_DIR / "outputs"
THUMBS_DIR = WORK_DIR / "thumbs"

for d in (UPLOADS_DIR, SEGMENTS_DIR, OUTPUTS_DIR, THUMBS_DIR):
    d.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Shorts Master Composer", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
app.mount("/thumbs", StaticFiles(directory=str(THUMBS_DIR)), name="thumbs")

# In-memory registry of uploaded/imported clips
_CLIPS_LOCK = threading.Lock()
CLIPS: Dict[str, dict] = {}


class ImportUrlsRequest(BaseModel):
    urls: List[str]
    auto_detect: bool = False
    default_auto_duration: float = 4.0


class DetectRequest(BaseModel):
    duration: float = Field(default=4.0, ge=0.5, le=60.0)


class ClipSpec(BaseModel):
    clip_id: str
    mode: Literal["auto", "manual"] = "auto"
    start: Optional[float] = 0.0
    end: Optional[float] = None
    auto_duration: float = Field(default=4.0, ge=0.5, le=60.0)


class BuildRequest(BaseModel):
    clips: List[ClipSpec]
    resolution: Literal["1080x1920", "720x1280"] = "1080x1920"
    fps: Literal[30, 60] = 30
    fit_mode: Literal["crop", "blur"] = "crop"
    transition: Literal["cut", "crossfade"] = "cut"
    crossfade_sec: float = Field(default=0.25, ge=0.08, le=1.0)
    normalize_audio: bool = True
    speed_preset: Literal["ultrafast", "veryfast", "fast"] = "veryfast"
    output_name: str = "master_short"


def _safe_name(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", name.strip()).strip("_")
    return cleaned[:64] or "master_short"


def _register_clip(path: Path, title: str, source_type: str, source_url: str = "") -> dict:
    clip_id = uuid.uuid4().hex[:10]
    info = probe_media(path)
    thumb_path = THUMBS_DIR / f"{clip_id}.jpg"
    thumb_ok = extract_thumbnail(path, thumb_path, min(0.6, max(0.0, info.duration * 0.2)))
    record = {
        "id": clip_id,
        "title": title,
        "source_type": source_type,
        "source_url": source_url,
        "path": str(path),
        "duration": info.duration,
        "width": info.width,
        "height": info.height,
        "fps": info.fps,
        "has_audio": info.has_audio,
        "codec": info.codec,
        "thumbnail": f"/thumbs/{clip_id}.jpg" if thumb_ok else None,
        "energy_curve": [],
        "detected": None,
    }
    with _CLIPS_LOCK:
        CLIPS[clip_id] = record
    return _public_clip(record)


def _public_clip(record: dict) -> dict:
    return {k: v for k, v in record.items() if k != "path"}


@app.get("/", response_class=HTMLResponse)
def index() -> HTMLResponse:
    return HTMLResponse((STATIC_DIR / "index.html").read_text(encoding="utf-8"))


@app.get("/api/health")
def health() -> dict:
    ffmpeg_ok = False
    ffmpeg_path = ""
    try:
        ffmpeg_path = get_ffmpeg_exe()
        ffmpeg_ok = True
    except Exception as exc:
        ffmpeg_path = str(exc)
    return {
        "ok": True,
        "ffmpeg_ok": ffmpeg_ok,
        "ffmpeg_path": ffmpeg_path,
        "clips_count": len(CLIPS),
    }


@app.get("/api/clips")
def list_clips() -> dict:
    with _CLIPS_LOCK:
        return {"clips": [_public_clip(c) for c in CLIPS.values()]}


@app.post("/api/clips/upload")
async def upload_clips(files: List[UploadFile] = File(...)) -> dict:
    allowed = {".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi"}
    added = []
    errors = []

    for f in files:
        orig_name = f.filename or "clip.mp4"
        ext = Path(orig_name).suffix.lower()
        if ext not in allowed:
            errors.append(f"{orig_name}: unsupported format ({ext})")
            continue
        dest = UPLOADS_DIR / f"{uuid.uuid4().hex[:8]}{ext}"
        try:
            with dest.open("wb") as out:
                shutil.copyfileobj(f.file, out)
            added.append(_register_clip(dest, Path(orig_name).stem, "upload"))
        except Exception as exc:
            dest.unlink(missing_ok=True)
            errors.append(f"{orig_name}: {exc}")
        finally:
            await f.close()

    return {"added": added, "errors": errors}


@app.post("/api/clips/import-urls")
def import_urls(req: ImportUrlsRequest) -> dict:
    cleaned = [u.strip() for u in req.urls if u.strip()]
    if not cleaned:
        raise HTTPException(status_code=400, detail="No URLs provided.")

    added = []
    errors = []

    def _fetch(url: str) -> dict:
        clip_folder = UPLOADS_DIR / f"yt_{uuid.uuid4().hex[:8]}"
        path, title = download_youtube_short(url, clip_folder)
        rec = _register_clip(path, title, "youtube", source_url=url)
        if req.auto_detect:
            try:
                best = detect_best_moment(path, target_duration=req.default_auto_duration)
                with _CLIPS_LOCK:
                    CLIPS[rec["id"]]["energy_curve"] = best.energy_curve
                    CLIPS[rec["id"]]["detected"] = {
                        "start": best.start,
                        "end": best.end,
                        "score": best.score,
                        "method": best.method,
                    }
                    rec = _public_clip(CLIPS[rec["id"]])
            except Exception:
                pass
        return rec

    with ThreadPoolExecutor(max_workers=min(4, len(cleaned))) as pool:
        future_map = {pool.submit(_fetch, u): u for u in cleaned}
        for fut in as_completed(future_map):
            url = future_map[fut]
            try:
                added.append(fut.result())
            except Exception as exc:
                errors.append(f"{url}: {exc}")

    return {"added": added, "errors": errors}


@app.post("/api/clips/{clip_id}/detect")
def detect_clip_best(clip_id: str, req: DetectRequest) -> dict:
    with _CLIPS_LOCK:
        rec = CLIPS.get(clip_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Clip not found.")

    best = detect_best_moment(rec["path"], target_duration=req.duration)
    detected = {
        "start": best.start,
        "end": best.end,
        "duration": best.duration,
        "score": best.score,
        "method": best.method,
    }
    with _CLIPS_LOCK:
        CLIPS[clip_id]["energy_curve"] = best.energy_curve
        CLIPS[clip_id]["detected"] = detected
    return {"clip_id": clip_id, "detected": detected, "energy_curve": best.energy_curve}


@app.delete("/api/clips/{clip_id}")
def delete_clip(clip_id: str) -> dict:
    with _CLIPS_LOCK:
        rec = CLIPS.pop(clip_id, None)
    if not rec:
        raise HTTPException(status_code=404, detail="Clip not found.")
    try:
        Path(rec["path"]).unlink(missing_ok=True)
    except Exception:
        pass
    thumb = THUMBS_DIR / f"{clip_id}.jpg"
    thumb.unlink(missing_ok=True)
    return {"deleted": clip_id}


@app.delete("/api/clips")
def clear_clips() -> dict:
    with _CLIPS_LOCK:
        items = list(CLIPS.values())
        CLIPS.clear()
    for rec in items:
        try:
            Path(rec["path"]).unlink(missing_ok=True)
        except Exception:
            pass
    for t in THUMBS_DIR.glob("*.jpg"):
        t.unlink(missing_ok=True)
    return {"cleared": len(items)}


@app.post("/api/build")
def start_build(req: BuildRequest) -> dict:
    if not req.clips:
        raise HTTPException(status_code=400, detail="Add at least one clip to build.")

    with _CLIPS_LOCK:
        missing = [c.clip_id for c in req.clips if c.clip_id not in CLIPS]
    if missing:
        raise HTTPException(status_code=404, detail=f"Unknown clip IDs: {', '.join(missing)}")

    job = jobs.create()
    thread = threading.Thread(target=_run_build_job, args=(job.id, req), daemon=True)
    thread.start()
    return {"job_id": job.id}


def _run_build_job(job_id: str, req: BuildRequest) -> None:
    width, height = (int(x) for x in req.resolution.split("x"))
    job_seg_dir = SEGMENTS_DIR / job_id
    job_seg_dir.mkdir(parents=True, exist_ok=True)

    total = len(req.clips)
    jobs.update(
        job_id,
        status="running",
        progress=2.0,
        message=f"Preparing {total} Shorts...",
        log=f"Started master build: {total} clips, {width}x{height} @ {req.fps}fps ({req.fit_mode}, {req.transition})",
    )

    try:
        # Step 1: Resolve trim ranges & normalize every clip in parallel for speed
        results_by_index: Dict[int, dict] = {}
        seg_paths_by_index: Dict[int, Path] = {}
        completed_count = 0
        lock = threading.Lock()

        def _process_one(idx: int, spec: ClipSpec) -> None:
            nonlocal completed_count
            with _CLIPS_LOCK:
                rec = dict(CLIPS[spec.clip_id])
            src = Path(rec["path"])
            dur = float(rec["duration"])

            if spec.mode == "auto":
                best = detect_best_moment(src, target_duration=spec.auto_duration)
                start, end = best.start, best.end
                method = best.method
                with _CLIPS_LOCK:
                    if spec.clip_id in CLIPS:
                        CLIPS[spec.clip_id]["energy_curve"] = best.energy_curve
                        CLIPS[spec.clip_id]["detected"] = {
                            "start": best.start,
                            "end": best.end,
                            "score": best.score,
                            "method": best.method,
                        }
            else:
                start = max(0.0, float(spec.start or 0.0))
                end = float(spec.end) if spec.end is not None else dur
                if end <= start:
                    end = min(dur, start + 3.0)
                method = "manual"

            seg_path = job_seg_dir / f"seg_{idx:03d}.mp4"
            seg_info = normalize_segment(
                src_path=src,
                out_path=seg_path,
                start_sec=start,
                end_sec=end,
                width=width,
                height=height,
                fps=req.fps,
                fit_mode=req.fit_mode,
                normalize_audio=req.normalize_audio,
                preset=req.speed_preset,
            )

            with lock:
                completed_count += 1
                pct = 5.0 + (completed_count / total) * 80.0
                seg_paths_by_index[idx] = seg_path
                results_by_index[idx] = {
                    "index": idx + 1,
                    "clip_id": spec.clip_id,
                    "title": rec["title"],
                    "mode": spec.mode,
                    "method": method,
                    "start": round(start, 2),
                    "end": round(end, 2),
                    "duration": round(seg_info.duration, 2),
                }
                jobs.update(
                    job_id,
                    progress=pct,
                    message=f"Processed {completed_count}/{total} clips...",
                    log=f"Clip {idx + 1}/{total} ({rec['title']}): {start:.2f}s–{end:.2f}s ({method})",
                )

        max_workers = min(max(1, (os.cpu_count() or 4) // 2), 4, total)
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            futs = [pool.submit(_process_one, idx, spec) for idx, spec in enumerate(req.clips)]
            for fut in as_completed(futs):
                fut.result()

        ordered_segments = [seg_paths_by_index[i] for i in range(total)]
        ordered_results = [results_by_index[i] for i in range(total)]

        # Step 2: Concatenate normalized segments
        jobs.update(
            job_id,
            progress=89.0,
            message="Stitching glitch-free master MP4...",
            log="Stitching normalized segments into final MP4...",
            clip_results=ordered_results,
        )

        safe_base = _safe_name(req.output_name)
        out_filename = f"{safe_base}_{job_id}.mp4"
        out_path = OUTPUTS_DIR / out_filename

        master_info = concat_segments(
            segments=ordered_segments,
            out_path=out_path,
            transition=req.transition,
            crossfade_sec=req.crossfade_sec,
            fps=req.fps,
            preset=req.speed_preset,
        )

        size_mb = round(out_path.stat().st_size / (1024 * 1024), 2)
        jobs.update(
            job_id,
            status="completed",
            progress=100.0,
            message=f"Master Short ready! ({master_info.duration:.1f}s, {size_mb} MB)",
            log=f"Done! Output: {out_filename} ({master_info.duration:.2f}s, {master_info.width}x{master_info.height}, {size_mb} MB)",
            output_file=out_filename,
            output_url=f"/api/outputs/{out_filename}",
            output_info={
                "duration": round(master_info.duration, 2),
                "width": master_info.width,
                "height": master_info.height,
                "fps": master_info.fps,
                "size_mb": size_mb,
                "clips_count": total,
            },
            clip_results=ordered_results,
        )
    except Exception as exc:
        jobs.update(
            job_id,
            status="failed",
            message="Build failed",
            error=str(exc),
            log=f"ERROR: {exc}",
        )
    finally:
        # Clean up temporary intermediate segments
        shutil.rmtree(job_seg_dir, ignore_errors=True)


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict:
    job = jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return job.to_dict()


@app.get("/api/outputs/{filename}")
def stream_output(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    path = OUTPUTS_DIR / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Output file not found.")
    return FileResponse(path, media_type="video/mp4")


@app.get("/api/outputs/{filename}/download")
def download_output(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    path = OUTPUTS_DIR / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Output file not found.")
    return FileResponse(
        path,
        media_type="video/mp4",
        filename=filename,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
