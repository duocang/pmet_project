"""Where admin sessions are kept.

Redis when ``REDIS_URL`` is set (every docker deployment), so sessions
survive an API restart and are shared between processes. Without it, as in
tests or a bare ``uvicorn``, they live in this process.
"""

import os
import time
from threading import Lock

import redis

_PREFIX = "pmet:admin:session:"


class SessionStoreUnavailable(RuntimeError):
    pass


class MemorySessions:
    def __init__(self):
        self._expires: dict[str, float] = {}
        self._lock = Lock()

    def add(self, sid: str, ttl: int) -> None:
        with self._lock:
            self._expires[sid] = time.monotonic() + ttl

    def exists(self, sid: str) -> bool:
        with self._lock:
            if self._expires.get(sid, 0) > time.monotonic():
                return True
            self._expires.pop(sid, None)
            return False

    def remove(self, sid: str) -> None:
        with self._lock:
            self._expires.pop(sid, None)

    def clear(self) -> None:
        with self._lock:
            self._expires.clear()


class RedisSessions:
    def __init__(self, client):
        self._redis = client

    def _write(self, operation):
        try:
            operation()
        except redis.RedisError as exc:
            raise SessionStoreUnavailable(str(exc)) from exc

    def add(self, sid: str, ttl: int) -> None:
        self._write(lambda: self._redis.set(_PREFIX + sid, 1, ex=ttl))

    def exists(self, sid: str) -> bool:
        # An unreachable store must not turn public pages into 500s.
        try:
            return bool(self._redis.exists(_PREFIX + sid))
        except redis.RedisError as exc:
            print(f"admin session lookup failed: {exc}", flush=True)
            return False

    def remove(self, sid: str) -> None:
        self._write(lambda: self._redis.delete(_PREFIX + sid))

    def clear(self) -> None:
        def drop():
            keys = list(self._redis.scan_iter(match=_PREFIX + "*"))
            if keys:
                self._redis.delete(*keys)

        self._write(drop)


def build_store():
    url = os.environ.get("REDIS_URL")
    if not url:
        return MemorySessions()
    return RedisSessions(redis.Redis.from_url(url, socket_timeout=2, socket_connect_timeout=2))
