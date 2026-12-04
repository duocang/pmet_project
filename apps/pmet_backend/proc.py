"""Process trees, for the liveness watchdog.

The worker spawns shell pipelines that fork their own children, so killing
only the top PID leaves orphans running. Only works from a container that
shares the worker's processes.
"""

from __future__ import annotations

import time


def uses_cpu(pid: int, seconds: float = 5) -> bool:
    """Whether the process and its descendants are computing: over 2 % of a core
    during the next `seconds`. The shell's own progress polling stays below that."""
    import psutil

    def used() -> float:
        total = 0.0
        try:
            parent = psutil.Process(pid)
            for p in [parent] + parent.children(recursive=True):
                try:
                    total += sum(p.cpu_times()[:4])     # with children that have finished
                except psutil.Error:
                    pass
        except psutil.Error:
            pass
        return total

    before = used()
    time.sleep(seconds)
    return used() - before > 0.02 * seconds


def kill_process_tree(pid: int) -> list[int]:
    """SIGTERM (then SIGKILL after 5s) the process and every descendant.

    Returns the list of PIDs we attempted to terminate so the caller can
    audit if needed.
    """
    import psutil

    killed: list[int] = []
    try:
        parent = psutil.Process(pid)
    except psutil.NoSuchProcess:
        return killed

    procs = [parent] + parent.children(recursive=True)
    for p in procs:
        try:
            p.terminate()
            killed.append(p.pid)
        except psutil.NoSuchProcess:
            pass

    def alive(p) -> bool:
        try:
            return p.status() != psutil.STATUS_ZOMBIE
        except psutil.NoSuchProcess:
            return False

    # Not psutil.wait_procs: on Linux it fails with EINVAL once the shell has been
    # reaped while its children remain, and they would never get the second signal.
    deadline = time.monotonic() + 5
    while any(map(alive, procs)) and time.monotonic() < deadline:
        time.sleep(0.1)
    for p in filter(alive, procs):
        try:
            p.kill()
        except psutil.NoSuchProcess:
            pass
    return killed
