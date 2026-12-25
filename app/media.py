from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional


@dataclass
class MediaInfo:
    path: Path
    duration: float
    width: int
    height: int
    fps: float
    has_audio: bool
    codec: str = ""


def get_ffmpeg_exe() -> str:
    """Return path to ffmpeg executable (system PATH or imageio-ffmpeg bundle)."""
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as exc:
        raise RuntimeError(
            "FFmpeg not found. Install FFmpeg or run `pip install imageio-ffmpeg`."
        ) from exc


def get_ffprobe_exe() -> Optional[str]:
    """Return path to ffprobe if installed on PATH."""
    return shutil.which("ffprobe")


def _run(cmd: list[str], timeout: Optional[int] = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def probe_media(path: str | Path) -> MediaInfo:
    """Inspect duration, dimensions, fps, and audio presence without failing if ffprobe is absent."""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Media file not found: {p}")

    ffprobe = get_ffprobe_exe()
    if ffprobe:
        res = _run(
            [
                ffprobe,
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(p),
            ],
            timeout=30,
        )
        if res.returncode == 0 and res.stdout.strip():
            data = json.loads(res.stdout)
            duration = float(data.get("format", {}).get("duration") or 0.0)
            width = height = 0
            fps = 30.0
            has_audio = False
            codec = ""
            for s in data.get("streams", []):
                if s.get("codec_type") == "video" and width == 0:
                    width = int(s.get("width") or 0)
                    height = int(s.get("height") or 0)
                    codec = str(s.get("codec_name") or "")
                    r = s.get("r_frame_rate") or s.get("avg_frame_rate") or "30/1"
                    if "/" in r:
                        num, den = r.split("/", 1)
                        try:
                            fps = float(num) / float(den) if float(den) else 30.0
                        except ValueError:
                            fps = 30.0
                    # Handle rotation tags
                    rot = 0
                    tags = s.get("tags") or {}
                    if "rotate" in tags:
                        try:
                            rot = abs(int(tags["rotate"])) % 360
                        except ValueError:
                            rot = 0
                    for sd in s.get("side_data_list") or []:
                        if "rotation" in sd:
                            try:
                                rot = abs(int(sd["rotation"])) % 360
                            except ValueError:
                                pass
                    if rot in (90, 270):
                        width, height = height, width
                elif s.get("codec_type") == "audio":
                    has_audio = True
            if duration > 0:
                return MediaInfo(
                    path=p,
                    duration=round(duration, 3),
                    width=width,
                    height=height,
                    fps=round(fps, 3) if fps > 0 else 30.0,
                    has_audio=has_audio,
                    codec=codec,
                )

    # Fallback: parse `ffmpeg -i` stderr (works with imageio-ffmpeg static builds)
    ffmpeg = get_ffmpeg_exe()
    res = _run([ffmpeg, "-hide_banner", "-i", str(p)], timeout=30)
    err = res.stderr or ""

    duration = 0.0
    m_dur = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", err)
    if m_dur:
        h, m, s = int(m_dur.group(1)), int(m_dur.group(2)), float(m_dur.group(3))
        duration = h * 3600 + m * 60 + s

    width = height = 0
    fps = 30.0
    codec = ""
    has_audio = bool(re.search(r"Stream #.*:\s*Audio:", err))

    m_vid = re.search(r"Stream #.*:\s*Video:\s*([a-zA-Z0-9_]+).*?(\d{2,5})x(\d{2,5})", err)
    if m_vid:
        codec = m_vid.group(1)
        width = int(m_vid.group(2))
        height = int(m_vid.group(3))

    m_fps = re.search(r"(\d+(?:\.\d+)?)\s*fps", err)
    if m_fps:
        try:
            fps = float(m_fps.group(1))
        except ValueError:
            fps = 30.0

    m_rot = re.search(r"rotation of\s*(-?\d+)", err)
    if m_rot and abs(int(m_rot.group(1))) % 360 in (90, 270):
        width, height = height, width

    return MediaInfo(
        path=p,
        duration=round(duration, 3),
        width=width,
        height=height,
        fps=round(fps, 3) if fps > 0 else 30.0,
        has_audio=has_audio,
        codec=codec,
    )


def download_youtube_short(
    url: str,
    dest_dir: Path,
    progress_cb: Optional[Callable[[str], None]] = None,
) -> tuple[Path, str]:
    """Download a YouTube Short (or any yt-dlp supported short URL) as MP4."""
    import yt_dlp

    dest_dir.mkdir(parents=True, exist_ok=True)
    ffmpeg_exe = get_ffmpeg_exe()

    def _hook(d: dict) -> None:
        if not progress_cb:
            return
        status = d.get("status")
        if status == "downloading":
            pct = d.get("_percent_str", "").strip()
            progress_cb(f"Downloading {pct}")
        elif status == "finished":
            progress_cb("Finalizing download...")

    out_tmpl = str(dest_dir / "%(id)s.%(ext)s")
    ydl_opts = {
        "format": "b[ext=mp4][height<=1920]/bv*[ext=mp4][height<=1920]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
        "outtmpl": out_tmpl,
        "merge_output_format": "mp4",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "ffmpeg_location": ffmpeg_exe,
        "progress_hooks": [_hook],
        "retries": 3,
        "fragment_retries": 3,
        "socket_timeout": 30,
    }

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        title = info.get("title") or info.get("id") or "YouTube Short"
        filename = ydl.prepare_filename(info)

    candidate = Path(filename)
    if candidate.exists():
        return candidate, title
    mp4_candidate = candidate.with_suffix(".mp4")
    if mp4_candidate.exists():
        return mp4_candidate, title
    # Fallback: pick newest video file in dest_dir
    files = sorted(
        (f for f in dest_dir.iterdir() if f.is_file() and f.suffix.lower() in {".mp4", ".mkv", ".webm", ".mov"}),
        key=lambda f: f.stat().st_mtime,
        reverse=True,
    )
    if not files:
        raise RuntimeError(f"Download completed but no video file was found for {url}")
    return files[0], title


def extract_thumbnail(video_path: Path, out_path: Path, time_sec: float = 0.5) -> bool:
    """Extract a crisp 9:16-friendly JPEG preview frame."""
    ffmpeg = get_ffmpeg_exe()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    res = _run(
        [
            ffmpeg,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            f"{max(0.0, time_sec):.3f}",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            "-vf",
            "scale=270:480:force_original_aspect_ratio=increase,crop=270:480",
            "-q:v",
            "4",
            str(out_path),
        ],
        timeout=20,
    )
    return res.returncode == 0 and out_path.exists()


def normalize_segment(
    src_path: Path,
    out_path: Path,
    start_sec: float,
    end_sec: float,
    width: int = 1080,
    height: int = 1920,
    fps: int = 30,
    fit_mode: str = "crop",
    normalize_audio: bool = True,
    micro_fade: float = 0.04,
    crf: int = 20,
    preset: str = "veryfast",
) -> MediaInfo:
    """
    Trim and normalize a single clip into a strictly uniform H.264/AAC MP4 segment.

    Guaranteed glitch-free concatenation properties:
    - Exact yuv420p pixel format, SAR 1:1, target WxH and constant FPS
    - Closed GOP aligned to FPS (`-g fps -keyint_min fps -sc_threshold 0`)
    - Constant 48kHz stereo AAC audio (synthesizes silence if clip has no audio)
    - Zero-aligned PTS/DTS (`setpts=PTS-STARTPTS`, `asetpts=PTS-STARTPTS`)
    - Tiny audio boundary fade-in/out to eliminate pops/clicks at cuts
    """
    ffmpeg = get_ffmpeg_exe()
    info = probe_media(src_path)

    start = max(0.0, float(start_sec))
    end = min(info.duration, float(end_sec)) if info.duration > 0 else float(end_sec)
    duration = max(0.2, end - start)
    if start + duration > info.duration and info.duration > 0.2:
        start = max(0.0, info.duration - duration)

    out_path.parent.mkdir(parents=True, exist_ok=True)

    if fit_mode == "blur":
        # Blurred 9:16 background + sharp centered foreground
        vf = (
            f"split[bg][fg];"
            f"[bg]scale={width}:{height}:force_original_aspect_ratio=increase,"
            f"crop={width}:{height},boxblur=20:10,eq=brightness=-0.06[bg2];"
            f"[fg]scale={width}:{height}:force_original_aspect_ratio=decrease[fg2];"
            f"[bg2][fg2]overlay=(W-w)/2:(H-h)/2,"
            f"fps={fps},setsar=1,format=yuv420p,setpts=PTS-STARTPTS[v]"
        )
    else:
        # Center crop-fill 9:16 (ideal for YouTube Shorts)
        vf = (
            f"[0:v]scale={width}:{height}:force_original_aspect_ratio=increase,"
            f"crop={width}:{height},fps={fps},setsar=1,format=yuv420p,setpts=PTS-STARTPTS[v]"
        )

    fade = min(max(0.0, micro_fade), duration * 0.25)
    fade_out_start = max(0.0, duration - fade)

    audio_chain_parts = ["aresample=48000:async=1:first_pts=0", "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo"]
    if info.has_audio and normalize_audio:
        audio_chain_parts.append("loudnorm=I=-14:TP=-1.5:LRA=11")
    if info.has_audio and fade > 0.005:
        audio_chain_parts.append(f"afade=t=in:st=0:d={fade:.3f}")
        audio_chain_parts.append(f"afade=t=out:st={fade_out_start:.3f}:d={fade:.3f}")
    audio_chain_parts.append("asetpts=PTS-STARTPTS")
    af = ",".join(audio_chain_parts)

    cmd: list[str] = [
        ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{start:.3f}",
        "-i",
        str(src_path),
    ]

    if info.has_audio:
        filter_complex = f"{vf};[0:a]{af}[a]"
    else:
        cmd.extend(["-f", "lavfi", "-t", f"{duration:.3f}", "-i", "anullsrc=r=48000:cl=stereo"])
        filter_complex = f"{vf};[1:a]{af}[a]"

    cmd.extend(
        [
            "-t",
            f"{duration:.3f}",
            "-filter_complex",
            filter_complex,
            "-map",
            "[v]",
            "-map",
            "[a]",
            "-c:v",
            "libx264",
            "-preset",
            preset,
            "-crf",
            str(crf),
            "-profile:v",
            "high",
            "-level",
            "4.1",
            "-pix_fmt",
            "yuv420p",
            "-r",
            str(fps),
            "-g",
            str(fps),
            "-keyint_min",
            str(fps),
            "-sc_threshold",
            "0",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-avoid_negative_ts",
            "make_zero",
            "-movflags",
            "+faststart",
            str(out_path),
        ]
    )

    res = _run(cmd, timeout=300)
    if res.returncode != 0 or not out_path.exists():
        raise RuntimeError(f"Failed to normalize {src_path.name}: {res.stderr.strip()}")
    return probe_media(out_path)


def concat_segments(
    segments: list[Path],
    out_path: Path,
    transition: str = "cut",
    crossfade_sec: float = 0.25,
    fps: int = 30,
    crf: int = 20,
    preset: str = "veryfast",
) -> MediaInfo:
    """
    Concatenate pre-normalized segments into the final master MP4.
    - `cut`: lightning-fast lossless concat demuxer on identically encoded GOPs (+faststart)
    - `crossfade`: smooth xfade + acrossfade transition graph
    """
    if not segments:
        raise ValueError("No segments provided to concatenate.")

    ffmpeg = get_ffmpeg_exe()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if len(segments) == 1:
        shutil.copy2(segments[0], out_path)
        return probe_media(out_path)

    if transition == "crossfade" and crossfade_sec > 0.05:
        infos = [probe_media(s) for s in segments]
        # Clamp crossfade so it never exceeds 40% of the shortest segment
        min_dur = min(i.duration for i in infos)
        xf = min(crossfade_sec, max(0.08, min_dur * 0.35))

        cmd: list[str] = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error"]
        for s in segments:
            cmd.extend(["-i", str(s)])

        v_parts: list[str] = []
        a_parts: list[str] = []
        v_prev = "[0:v]"
        a_prev = "[0:a]"
        offset = infos[0].duration - xf

        for idx in range(1, len(segments)):
            v_out = f"[v{idx}]" if idx < len(segments) - 1 else "[vout]"
            a_out = f"[a{idx}]" if idx < len(segments) - 1 else "[aout]"
            v_parts.append(
                f"{v_prev}[{idx}:v]xfade=transition=fade:duration={xf:.3f}:offset={max(0.0, offset):.3f}{v_out}"
            )
            a_parts.append(
                f"{a_prev}[{idx}:a]acrossfade=d={xf:.3f}:c1=tri:c2=tri{a_out}"
            )
            v_prev = v_out
            a_prev = a_out
            offset += infos[idx].duration - xf

        filter_complex = ";".join(v_parts + a_parts)
        cmd.extend(
            [
                "-filter_complex",
                filter_complex,
                "-map",
                "[vout]",
                "-map",
                "[aout]",
                "-c:v",
                "libx264",
                "-preset",
                preset,
                "-crf",
                str(crf),
                "-pix_fmt",
                "yuv420p",
                "-r",
                str(fps),
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-movflags",
                "+faststart",
                str(out_path),
            ]
        )
        res = _run(cmd, timeout=600)
        if res.returncode != 0 or not out_path.exists():
            raise RuntimeError(f"Crossfade concat failed: {res.stderr.strip()}")
        return probe_media(out_path)

    # Hard cut concat demuxer (fast, zero quality loss, zero glitch because segments share identical codec/GOP)
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as tf:
        list_path = Path(tf.name)
        for seg in segments:
            safe = str(seg.resolve()).replace("\\", "/").replace("'", "'\\''")
            tf.write(f"file '{safe}'\n")

    try:
        res = _run(
            [
                ffmpeg,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                str(list_path),
                "-c",
                "copy",
                "-movflags",
                "+faststart",
                str(out_path),
            ],
            timeout=180,
        )
        if res.returncode != 0 or not out_path.exists():
            raise RuntimeError(f"Concat failed: {res.stderr.strip()}")
    finally:
        list_path.unlink(missing_ok=True)

    return probe_media(out_path)
