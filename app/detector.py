from __future__ import annotations

import array
import math
import subprocess
import tempfile
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import List

from .media import get_ffmpeg_exe, probe_media


@dataclass
class BestMomentResult:
    start: float
    end: float
    duration: float
    clip_duration: float
    score: float
    energy_curve: List[float]
    method: str


def _extract_audio_rms(video_path: Path, step_sec: float = 0.25, sample_rate: int = 8000) -> list[float]:
    """Extract lightweight mono PCM audio and compute normalized RMS energy per time bin."""
    ffmpeg = get_ffmpeg_exe()
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        wav_path = Path(tf.name)

    try:
        res = subprocess.run(
            [
                ffmpeg,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(video_path),
                "-vn",
                "-ac",
                "1",
                "-ar",
                str(sample_rate),
                "-f",
                "wav",
                str(wav_path),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=45,
        )
        if res.returncode != 0 or not wav_path.exists() or wav_path.stat().st_size <= 44:
            return []

        with wave.open(str(wav_path), "rb") as wf:
            frames = wf.readframes(wf.getnframes())
            samples = array.array("h")
            samples.frombytes(frames)

        bin_size = max(1, int(sample_rate * step_sec))
        rms_bins: list[float] = []
        for i in range(0, len(samples), bin_size):
            chunk = samples[i : i + bin_size]
            if not chunk:
                continue
            mean_sq = sum(s * s for s in chunk) / len(chunk)
            rms_bins.append(math.sqrt(mean_sq))

        if not rms_bins:
            return []
        max_rms = max(rms_bins)
        if max_rms <= 0:
            return [0.0 for _ in rms_bins]
        return [round(v / max_rms, 4) for v in rms_bins]
    finally:
        wav_path.unlink(missing_ok=True)


def _extract_scene_activity(video_path: Path, clip_duration: float, step_sec: float = 0.25) -> list[float]:
    """
    Fast visual motion / cut activity detector using FFmpeg scene score metadata.
    Returns normalized activity bins aligned to `step_sec`.
    """
    ffmpeg = get_ffmpeg_exe()
    n_bins = max(1, int(math.ceil(clip_duration / step_sec)))
    bins = [0.0] * n_bins

    cmd = [
        ffmpeg,
        "-hide_banner",
        "-i",
        str(video_path),
        "-vf",
        "scale=160:-2,select='gt(scene,0.08)',showinfo",
        "-an",
        "-f",
        "null",
        "-",
    ]
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=35,
        )
    except Exception:
        return bins

    import re

    for line in (res.stderr or "").splitlines():
        if "pts_time:" not in line:
            continue
        m = re.search(r"pts_time:\s*([0-9.]+)", line)
        if not m:
            continue
        t = float(m.group(1))
        idx = min(n_bins - 1, max(0, int(t / step_sec)))
        bins[idx] += 1.0

    max_v = max(bins) if bins else 0.0
    if max_v > 0:
        return [round(v / max_v, 4) for v in bins]
    return bins


def detect_best_moment(
    video_path: str | Path,
    target_duration: float = 4.0,
    step_sec: float = 0.25,
) -> BestMomentResult:
    """
    Find the highest-impact continuous window of `target_duration` seconds in a Short.

    Combines:
    - Audio RMS loudness energy (peaks = loud reactions, drops, hooks, punchlines)
    - Audio onset/delta jump (rewards energetic transitions into the moment)
    - Visual scene/motion activity (rewards action & cut density)
    """
    p = Path(video_path)
    info = probe_media(p)
    clip_dur = max(0.0, info.duration)

    if clip_dur <= 0:
        return BestMomentResult(0.0, 0.0, 0.0, 0.0, 0.0, [], "fallback")

    target = max(0.5, min(target_duration, clip_dur))
    if clip_dur <= target + 0.15:
        return BestMomentResult(
            start=0.0,
            end=round(clip_dur, 2),
            duration=round(clip_dur, 2),
            clip_duration=round(clip_dur, 2),
            score=1.0,
            energy_curve=[1.0] * 12,
            method="full-clip",
        )

    audio_bins = _extract_audio_rms(p, step_sec=step_sec) if info.has_audio else []
    visual_bins = _extract_scene_activity(p, clip_dur, step_sec=step_sec)

    n_bins = max(len(audio_bins), len(visual_bins), int(math.ceil(clip_dur / step_sec)))
    if not audio_bins:
        audio_bins = [0.0] * n_bins
    elif len(audio_bins) < n_bins:
        audio_bins.extend([0.0] * (n_bins - len(audio_bins)))
    if len(visual_bins) < n_bins:
        visual_bins.extend([0.0] * (n_bins - len(visual_bins)))

    # Compute combined energy curve
    combined: list[float] = []
    has_audio_signal = any(v > 0.01 for v in audio_bins)
    has_visual_signal = any(v > 0.01 for v in visual_bins)

    if has_audio_signal and has_visual_signal:
        for i in range(n_bins):
            prev = audio_bins[i - 1] if i > 0 else audio_bins[i]
            onset = max(0.0, audio_bins[i] - prev)
            score = 0.58 * audio_bins[i] + 0.22 * onset + 0.20 * visual_bins[i]
            combined.append(round(score, 4))
        method = "audio+visual"
    elif has_audio_signal:
        for i in range(n_bins):
            prev = audio_bins[i - 1] if i > 0 else audio_bins[i]
            onset = max(0.0, audio_bins[i] - prev)
            score = 0.72 * audio_bins[i] + 0.28 * onset
            combined.append(round(score, 4))
        method = "audio-energy"
    elif has_visual_signal:
        combined = list(visual_bins)
        method = "visual-motion"
    else:
        # Silent static clip fallback: center slice
        start = max(0.0, (clip_dur - target) / 2.0)
        return BestMomentResult(
            start=round(start, 2),
            end=round(start + target, 2),
            duration=round(target, 2),
            clip_duration=round(clip_dur, 2),
            score=0.5,
            energy_curve=[0.5] * 24,
            method="center-fallback",
        )

    win_bins = max(1, int(round(target / step_sec)))
    best_idx = 0
    best_score = -1.0

    # Slight preference away from the very first 0.25s silence/fade if possible
    min_idx = 1 if (n_bins - win_bins) > 3 else 0

    for i in range(min_idx, max(min_idx + 1, n_bins - win_bins + 1)):
        window = combined[i : i + win_bins]
        if not window:
            continue
        avg = sum(window) / len(window)
        peak = max(window)
        # Boost slightly for strong opening hook inside first 25% of the window
        hook_bins = max(1, win_bins // 4)
        hook = sum(window[:hook_bins]) / hook_bins
        total = 0.60 * avg + 0.25 * peak + 0.15 * hook
        if total > best_score:
            best_score = total
            best_idx = i

    start_sec = round(min(best_idx * step_sec, max(0.0, clip_dur - target)), 2)
    end_sec = round(min(clip_dur, start_sec + target), 2)

    # Downsample curve to <= 48 points for snappy UI sparklines
    curve = combined
    if len(curve) > 48:
        stride = len(curve) / 48.0
        sampled = []
        for i in range(48):
            a = int(i * stride)
            b = max(a + 1, int((i + 1) * stride))
            sampled.append(round(max(curve[a:b]), 3))
        curve = sampled
    max_c = max(curve) if curve else 1.0
    if max_c > 0:
        curve = [round(v / max_c, 3) for v in curve]

    return BestMomentResult(
        start=start_sec,
        end=end_sec,
        duration=round(end_sec - start_sec, 2),
        clip_duration=round(clip_dur, 2),
        score=round(min(1.0, best_score), 3),
        energy_curve=curve,
        method=method,
    )
