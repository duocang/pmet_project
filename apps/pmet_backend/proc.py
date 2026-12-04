"""Process-tree termination for the liveness watchdog.

The worker spawns shell pipelines that fork their own children, so killing
only the top PID leaves orphans running. Only works from a container that
shares the worker's processes.
"""

from __future__ import annotations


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
    _, alive = psutil.wait_procs(procs, timeout=5)
    for p in alive:
        try:
            p.kill()
        except psutil.NoSuchProcess:
            pass
    return killed
