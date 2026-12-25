from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class JobState:
    id: str
    status: str = "queued"  # queued | running | completed | failed
    progress: float = 0.0
    message: str = "Queued..."
    created_at: float = field(default_factory=time.time)
    finished_at: Optional[float] = None
    output_file: Optional[str] = None
    output_url: Optional[str] = None
    output_info: Optional[Dict[str, Any]] = None
    error: Optional[str] = None
    logs: List[str] = field(default_factory=list)
    clip_results: List[Dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "status": self.status,
            "progress": round(self.progress, 1),
            "message": self.message,
            "created_at": self.created_at,
            "finished_at": self.finished_at,
            "output_file": self.output_file,
            "output_url": self.output_url,
            "output_info": self.output_info,
            "error": self.error,
            "logs": self.logs[-40:],
            "clip_results": self.clip_results,
        }


class JobManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: Dict[str, JobState] = {}

    def create(self) -> JobState:
        job_id = uuid.uuid4().hex[:12]
        job = JobState(id=job_id)
        with self._lock:
            self._jobs[job_id] = job
        return job

    def get(self, job_id: str) -> Optional[JobState]:
        with self._lock:
            return self._jobs.get(job_id)

    def update(
        self,
        job_id: str,
        *,
        status: Optional[str] = None,
        progress: Optional[float] = None,
        message: Optional[str] = None,
        log: Optional[str] = None,
        output_file: Optional[str] = None,
        output_url: Optional[str] = None,
        output_info: Optional[Dict[str, Any]] = None,
        error: Optional[str] = None,
        clip_results: Optional[List[Dict[str, Any]]] = None,
    ) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            if status is not None:
                job.status = status
                if status in ("completed", "failed"):
                    job.finished_at = time.time()
            if progress is not None:
                job.progress = max(0.0, min(100.0, progress))
            if message is not None:
                job.message = message
            if log:
                stamp = time.strftime("%H:%M:%S")
                job.logs.append(f"[{stamp}] {log}")
            if output_file is not None:
                job.output_file = output_file
            if output_url is not None:
                job.output_url = output_url
            if output_info is not None:
                job.output_info = output_info
            if error is not None:
                job.error = error
            if clip_results is not None:
                job.clip_results = clip_results


jobs = JobManager()
