"""End-to-end smoke test for Shorts Master Composer's glitch-free FFmpeg pipeline."""
from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.detector import detect_best_moment
from app.media import concat_segments, get_ffmpeg_exe, normalize_segment, probe_media


def _make_sample_clip(path: Path, width: int, height: int, fps: int, duration: float, color: str, with_audio: bool, loud_at: float | None = None) -> None:
    ffmpeg = get_ffmpeg_exe()
    cmd = [
        ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"color=c={color}:s={width}x{height}:r={fps}:d={duration}",
    ]
    if with_audio:
        # Quiet tone with an optional loud spike around `loud_at`
        if loud_at is not None:
            vol_expr = f"if(between(t\\,{loud_at}\\,{loud_at+2.0})\\,0.9\\,0.08)"
        else:
            vol_expr = "0.25"
        cmd += [
            "-f",
            "lavfi",
            "-i",
            f"aevalsrc=exprs=sin(2*PI*440*t)*{vol_expr}:s=44100:d={duration}",
        ]
    cmd += ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]
    if with_audio:
        cmd += ["-c:a", "aac", "-shortest"]
    cmd.append(str(path))
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert res.returncode == 0, f"Failed creating sample clip: {res.stderr}"


def main() -> None:
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        # Mixed resolutions, FPS, and one silent clip to stress-test normalization
        c1 = tmp / "clip1_1080_30.mp4"
        c2 = tmp / "clip2_720_24_silent.mp4"
        c3 = tmp / "clip3_landscape_60.mp4"

        _make_sample_clip(c1, 540, 960, 30, 6.0, "blue", True, loud_at=3.0)
        _make_sample_clip(c2, 360, 640, 24, 5.0, "green", False)
        _make_sample_clip(c3, 640, 360, 60, 6.0, "red", True, loud_at=1.5)

        # Auto best-moment detection check
        best1 = detect_best_moment(c1, target_duration=2.0)
        print(f"Best moment clip1: {best1.start}s-{best1.end}s ({best1.method}, score={best1.score})")
        assert best1.start >= 2.0, f"Expected loud peak near 3.0s, got {best1.start}s"

        best2 = detect_best_moment(c2, target_duration=2.0)
        print(f"Best moment clip2 (silent): {best2.start}s-{best2.end}s ({best2.method})")

        # Normalize each segment to uniform 720x1280 @ 30fps
        s1 = tmp / "s1.mp4"
        s2 = tmp / "s2.mp4"
        s3 = tmp / "s3.mp4"
        normalize_segment(c1, s1, best1.start, best1.end, width=720, height=1280, fps=30, fit_mode="crop", preset="ultrafast")
        normalize_segment(c2, s2, 1.0, 3.0, width=720, height=1280, fps=30, fit_mode="crop", preset="ultrafast")
        normalize_segment(c3, s3, 1.5, 3.5, width=720, height=1280, fps=30, fit_mode="blur", preset="ultrafast")

        master_cut = tmp / "master_cut.mp4"
        info_cut = concat_segments([s1, s2, s3], master_cut, transition="cut", fps=30, preset="ultrafast")
        print(f"Master (cut): {info_cut.duration}s, {info_cut.width}x{info_cut.height}, {info_cut.fps}fps, audio={info_cut.has_audio}")
        assert info_cut.width == 720 and info_cut.height == 1280
        assert info_cut.has_audio is True
        assert 5.7 <= info_cut.duration <= 6.3, f"Unexpected cut duration: {info_cut.duration}"

        master_xf = tmp / "master_xf.mp4"
        info_xf = concat_segments([s1, s2, s3], master_xf, transition="crossfade", crossfade_sec=0.25, fps=30, preset="ultrafast")
        print(f"Master (crossfade): {info_xf.duration}s, {info_xf.width}x{info_xf.height}, {info_xf.fps}fps, audio={info_xf.has_audio}")
        assert info_xf.width == 720 and info_xf.height == 1280
        assert info_xf.has_audio is True
        assert 5.2 <= info_xf.duration <= 5.9, f"Unexpected crossfade duration: {info_xf.duration}"

        print("ALL PIPELINE TESTS PASSED!")


if __name__ == "__main__":
    main()
