"""Atomic, locked persistence for per-task JSON metadata files."""

from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import tempfile
from typing import Iterator


def write_task_meta(task_file: Path, data: dict) -> None:
    """Atomically write task metadata JSON via a temp file in the same directory."""
    task_file.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, indent=2)
    fd, tmp_name = tempfile.mkstemp(
        dir=str(task_file.parent),
        prefix=f".{task_file.name}.",
        suffix=".tmp",
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
            os.fchmod(fh.fileno(), 0o644)   # mkstemp gives 0600; make deploy reads it as a host user
        os.replace(tmp_name, task_file)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


@contextmanager
def task_lock(task_file: Path) -> Iterator[None]:
    """Acquire an exclusive advisory lock for read-modify-write on task_file."""
    task_file.parent.mkdir(parents=True, exist_ok=True)
    lock_path = task_file.with_name(f".{task_file.stem}.lock")
    with open(lock_path, "a+") as lock_fh:
        fcntl.flock(lock_fh.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)
