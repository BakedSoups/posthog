import time
import typing
from contextlib import contextmanager


class CumulativeTimer:
    """Accumulate wall-clock time spent across many timed sections.

    Used to attribute pipeline time to a stage (e.g. total time a producer spends blocked on
    `queue.put`) without cluttering the timed code. Each `time()` call keeps its own start time,
    so overlapping sections from concurrent asyncio tasks accumulate correctly.
    """

    def __init__(self) -> None:
        self.total_seconds: float = 0.0

    @contextmanager
    def time(self) -> typing.Iterator[None]:
        start = time.monotonic()
        try:
            yield
        finally:
            self.total_seconds += time.monotonic() - start
