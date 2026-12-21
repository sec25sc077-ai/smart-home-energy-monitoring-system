"""Small in-memory sliding-window rate limiter for auth and OTP endpoints.

Per-instance only; database-level OTP cooldowns and account lockouts provide
the durable protection shared across instances.
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException

_lock = threading.Lock()
_hits: dict[str, deque[float]] = defaultdict(deque)


def check_rate_limit(key: str, limit: int, window_seconds: int) -> None:
    now = time.time()
    with _lock:
        bucket = _hits[key]
        cutoff = now - window_seconds
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= limit:
            retry = max(int(bucket[0] + window_seconds - now), 1)
            raise HTTPException(
                status_code=429,
                detail=f"Too many requests. Please try again in {retry} seconds.",
                headers={"Retry-After": str(retry)},
            )
        bucket.append(now)


def reset_rate_limits() -> None:
    with _lock:
        _hits.clear()
