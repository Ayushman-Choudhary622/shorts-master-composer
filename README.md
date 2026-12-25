# Shorts Master Composer

A fast, **zero-glitch** GUI studio built specifically for **YouTube Shorts (9:16)**. Add 10–12 (or any number of) Shorts clips — either by pasting YouTube Shorts URLs or dragging in local video files — and let the system:

- **Auto-find the best moment** of every Short (fast audio energy + onset + visual motion scoring), OR
- **Trim manually** from any exact `start` → `end` second you choose,
- **Normalize every clip** to identical H.264 / `yuv420p` / closed-GOP / 48 kHz stereo AAC segments so there are **no frozen frames, no audio/video drift, no codec glitches, and no cut pops**,
- **Stitch & download** a ready-to-upload 9:16 `.mp4` Master Short directly from the browser.

## Features

- **Bulk YouTube Shorts URL importer** (downloads in parallel via `yt-dlp`) + **drag-and-drop local uploads** (`.mp4`, `.mov`, `.webm`, `.mkv`)
- **Per-clip Auto / Manual mode** with instant energy-curve sparkline preview
- **Zero-glitch FFmpeg normalization** (handles mixed resolutions, frame rates, landscape clips with crop or blurred 9:16 background, and silent clips automatically)
- **Clean Hard Cut** (ultra-fast lossless concat demuxer on aligned GOPs) or **Smooth Crossfade** transitions
- **Audio loudness normalization** (`-14 LUFS`) with micro fade-in/fade-out at clip boundaries
- **Parallel processing** with live progress bar, logs, in-browser 9:16 preview player, and one-click MP4 download
- **Auto-bundled FFmpeg fallback** via `imageio-ffmpeg` (works even without manually installing FFmpeg on Windows/macOS/Linux)

## Quick Start

### Windows (one click)
Double-click `start.bat` — it creates a virtual environment, installs dependencies, and opens the GUI at `http://127.0.0.1:8000`.

### macOS / Linux
```bash
chmod +x start.sh
./start.sh
```

### Manual
```bash
pip install -r requirements.txt
python run.py
```

### Docker
```bash
docker build -t shorts-master-composer .
docker run -p 8000:8000 shorts-master-composer
```

## Run Pipeline Verification Test
```bash
python tests/test_pipeline.py
```

## Tech Stack
- **Backend**: FastAPI, Python 3.12, `yt-dlp`, FFmpeg (`imageio-ffmpeg` fallback)
- **Frontend**: Lightweight responsive dark Studio UI (vanilla HTML/CSS/JS, zero build step)
