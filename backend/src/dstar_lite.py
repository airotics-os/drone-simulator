"""
D* Lite incremental path-planning algorithm for drone routing.

D* Lite searches from goal→start and maintains state so that when edge
costs change (waypoint moved, no-fly zone added) only the affected
portion of the search graph is recomputed — far faster than a full A*
replan.

Reference: Koenig & Likhachev, "D* Lite", AAAI 2002.
"""
from __future__ import annotations

import heapq
import math
from typing import Iterator, Optional

import numpy as np

# 8-directional movement (dr, dc, base_cost)
_DIRS = (
    (-1, 0, 1.0),
    (1, 0, 1.0),
    (0, -1, 1.0),
    (0, 1, 1.0),
    (-1, -1, 1.41421356),
    (-1, 1, 1.41421356),
    (1, -1, 1.41421356),
    (1, 1, 1.41421356),
)


class DStarLite:
    """
    D* Lite on a 2-D weighted grid.

    - weight > 0  → traversable (cost = move_cost * weight)
    - weight == 0 → blocked
    """

    def __init__(
        self,
        weights: np.ndarray,
        start: tuple[int, int],
        goal: tuple[int, int],
    ) -> None:
        self.rows, self.cols = weights.shape
        self.weights = weights.copy()
        self.start = start
        self.goal = goal
        self.km: float = 0.0  # accumulated heuristic modifier

        self.INF = float("inf")

        # g and rhs stored as dicts (sparse — most cells stay at INF)
        self.g: dict[tuple[int, int], float] = {}
        self.rhs: dict[tuple[int, int], float] = {}

        # Priority queue: entries are (key, node)
        # key is a 2-tuple (k1, k2)
        self._heap: list[tuple[tuple[float, float], int, tuple[int, int]]] = []
        self._counter = 0  # tie-breaker
        self._in_queue: set[tuple[int, int]] = set()

        # Initialise goal
        self.rhs[self.goal] = 0.0
        self._insert(self.goal)

    # ── helpers ────────────────────────────────────────────────────────────────

    def _g(self, s: tuple[int, int]) -> float:
        return self.g.get(s, self.INF)

    def _rhs(self, s: tuple[int, int]) -> float:
        return self.rhs.get(s, self.INF)

    def _heuristic(self, a: tuple[int, int], b: tuple[int, int]) -> float:
        """Octile distance (consistent & admissible for 8-dir grids)."""
        dr = abs(a[0] - b[0])
        dc = abs(a[1] - b[1])
        return max(dr, dc) + (1.41421356 - 1.0) * min(dr, dc)

    def _calculate_key(self, s: tuple[int, int]) -> tuple[float, float]:
        g_s = self._g(s)
        rhs_s = self._rhs(s)
        mn = min(g_s, rhs_s)
        return (mn + self._heuristic(self.start, s) + self.km, mn)

    def _insert(self, s: tuple[int, int]) -> None:
        key = self._calculate_key(s)
        self._counter += 1
        heapq.heappush(self._heap, (key, self._counter, s))
        self._in_queue.add(s)

    def _neighbours(self, s: tuple[int, int]) -> list[tuple[int, int]]:
        r, c = s
        result: list[tuple[int, int]] = []
        for dr, dc, _ in _DIRS:
            nr, nc = r + dr, c + dc
            if 0 <= nr < self.rows and 0 <= nc < self.cols:
                result.append((nr, nc))
        return result

    def _cost(self, a: tuple[int, int], b: tuple[int, int]) -> float:
        """Movement cost from a to b.  Returns INF if b is blocked."""
        w = self.weights[b[0], b[1]]
        if w == 0:
            return self.INF
        dr = abs(a[0] - b[0])
        dc = abs(a[1] - b[1])
        base = 1.41421356 if (dr + dc) == 2 else 1.0
        return base * float(w)

    # ── core algorithm ────────────────────────────────────────────────────────

    def _update_vertex(self, u: tuple[int, int]) -> None:
        """Recalculate rhs for u and requeue if locally inconsistent."""
        if u != self.goal:
            # rhs(u) = min over successors s of (cost(u,s) + g(s))
            best = self.INF
            for s in self._neighbours(u):
                c = self._cost(u, s)
                if c < self.INF:
                    val = c + self._g(s)
                    if val < best:
                        best = val
            self.rhs[u] = best

        # Remove from queue (lazy — just mark not in queue)
        self._in_queue.discard(u)

        # Re-insert if locally inconsistent
        if self._g(u) != self._rhs(u):
            self._insert(u)

    def compute_shortest_path(self, max_expansions: int = 0) -> int:
        """
        Expand nodes until start is locally consistent and no cheaper
        nodes remain on the open list.

        Returns the number of node expansions performed.
        """
        expansions = 0
        start_key = self._calculate_key(self.start)

        while self._heap:
            top_key, _, top_node = self._heap[0]

            # Stop when start is consistent and no better keys exist
            if top_key >= start_key and self._g(self.start) == self._rhs(self.start):
                break

            heapq.heappop(self._heap)

            # Skip stale entries
            if top_node not in self._in_queue:
                continue
            self._in_queue.discard(top_node)

            u = top_node
            k_old = top_key
            k_new = self._calculate_key(u)

            if k_old < k_new:
                # Requeue with updated key
                self._insert(u)
            elif self._g(u) > self._rhs(u):
                # Locally over-consistent → make consistent
                self.g[u] = self._rhs(u)
                for s in self._neighbours(u):
                    self._update_vertex(s)
            else:
                # Locally under-consistent → reset
                self.g[u] = self.INF
                self._update_vertex(u)
                for s in self._neighbours(u):
                    self._update_vertex(s)

            expansions += 1
            if max_expansions > 0 and expansions >= max_expansions:
                break

            # Recalculate start key for loop condition
            start_key = self._calculate_key(self.start)

        return expansions

    def extract_path(self) -> Optional[list[tuple[int, int]]]:
        """
        Extract the path from start to goal by greedily following
        the lowest-cost successor at each step.

        Returns None if no path exists (g(start) == INF).
        """
        if self._g(self.start) >= self.INF:
            return None

        path: list[tuple[int, int]] = [self.start]
        current = self.start
        max_steps = self.rows * self.cols  # safety limit

        while current != self.goal and max_steps > 0:
            max_steps -= 1
            best_next: Optional[tuple[int, int]] = None
            best_cost = self.INF

            for s in self._neighbours(current):
                c = self._cost(current, s)
                if c < self.INF:
                    total = c + self._g(s)
                    if total < best_cost:
                        best_cost = total
                        best_next = s

            if best_next is None:
                return None  # stuck

            path.append(best_next)
            current = best_next

        return path if current == self.goal else None

    # ── incremental replanning ────────────────────────────────────────────────

    def update_cost(self, r: int, c: int, new_weight: int) -> None:
        """
        Notify the planner that a cell's weight has changed.
        Call compute_shortest_path() afterwards to replan.
        """
        old_weight = self.weights[r, c]
        if old_weight == new_weight:
            return
        self.weights[r, c] = new_weight

        node = (r, c)
        # Update this node and all its neighbours
        self._update_vertex(node)
        for nb in self._neighbours(node):
            self._update_vertex(nb)

    def update_start(self, new_start: tuple[int, int]) -> None:
        """
        Move the start position (e.g. waypoint was dragged).
        Adjusts km so existing g-values remain valid.
        """
        self.km += self._heuristic(self.start, new_start)
        self.start = new_start

    def replan(
        self,
        new_start: Optional[tuple[int, int]] = None,
        cost_changes: Optional[list[tuple[int, int, int]]] = None,
    ) -> Optional[list[tuple[int, int]]]:
        """
        Incrementally replan after start movement and/or cost changes.

        Parameters
        ----------
        new_start     : New start cell (row, col) if the start moved.
        cost_changes  : List of (row, col, new_weight) for changed cells.

        Returns
        -------
        Path as list of (row, col) or None if unreachable.
        """
        if new_start is not None:
            self.update_start(new_start)

        if cost_changes:
            for r, c, w in cost_changes:
                self.update_cost(r, c, w)

        self.compute_shortest_path()
        return self.extract_path()


# ── Streaming wrapper (mirrors _astar_generator interface) ────────────────────


def dstar_lite_generator(
    weights: np.ndarray,
    start: tuple[int, int],
    end: tuple[int, int],
    emit_every: int = 2000,
) -> Iterator[dict]:
    """
    Generator-based D* Lite on a 2D weight matrix.

    Yields the same event types as _astar_generator for drop-in
    compatibility with the streaming SSE pipeline.

    Yields
    ------
    {"type": "progress", "explored": int, "open_size": int}
    {"type": "frontier_pixels", "pixels": [(row, col), ...]}
    {"type": "done", "path": [(row, col), ...]}
    {"type": "no_path"}
    """
    rows, cols = weights.shape
    INF = float("inf")

    def h(a_r: int, a_c: int, b_r: int, b_c: int) -> float:
        dr = abs(a_r - b_r)
        dc = abs(a_c - b_c)
        return max(dr, dc) + (1.41421356 - 1.0) * min(dr, dc)

    # D* Lite searches from goal → start
    g: dict[tuple[int, int], float] = {}
    rhs: dict[tuple[int, int], float] = {}
    km: float = 0.0

    def _g(s: tuple[int, int]) -> float:
        return g.get(s, INF)

    def _rhs(s: tuple[int, int]) -> float:
        return rhs.get(s, INF)

    def _key(s: tuple[int, int]) -> tuple[float, float]:
        g_s, rhs_s = _g(s), _rhs(s)
        mn = min(g_s, rhs_s)
        return (mn + h(start[0], start[1], s[0], s[1]) + km, mn)

    # Priority queue
    counter = 0
    heap: list[tuple[tuple[float, float], int, tuple[int, int]]] = []
    in_queue: set[tuple[int, int]] = set()

    def _insert(s: tuple[int, int]) -> None:
        nonlocal counter
        key = _key(s)
        counter += 1
        heapq.heappush(heap, (key, counter, s))
        in_queue.add(s)

    def _neighbours(s: tuple[int, int]) -> list[tuple[int, int]]:
        r, c = s
        result = []
        for dr, dc, _ in _DIRS:
            nr, nc = r + dr, c + dc
            if 0 <= nr < rows and 0 <= nc < cols:
                result.append((nr, nc))
        return result

    def _cost(a: tuple[int, int], b: tuple[int, int]) -> float:
        w = weights[b[0], b[1]]
        if w == 0:
            return INF
        dr = abs(a[0] - b[0])
        dc = abs(a[1] - b[1])
        base = 1.41421356 if (dr + dc) == 2 else 1.0
        return base * float(w)

    def _update_vertex(u: tuple[int, int]) -> None:
        if u != end:  # end is goal in D* Lite
            best = INF
            for s in _neighbours(u):
                c = _cost(u, s)
                if c < INF:
                    val = c + _g(s)
                    if val < best:
                        best = val
            rhs[u] = best
        in_queue.discard(u)
        if _g(u) != _rhs(u):
            _insert(u)

    # Initialize goal
    rhs[end] = 0.0
    _insert(end)

    explored = 0
    frontier_batch: list[tuple[int, int]] = []

    while heap:
        top_key, _, top_node = heap[0]
        start_key = _key(start)

        if top_key >= start_key and _g(start) == _rhs(start):
            break

        heapq.heappop(heap)

        if top_node not in in_queue:
            continue
        in_queue.discard(top_node)

        u = top_node
        k_old = top_key
        k_new = _key(u)

        if k_old < k_new:
            _insert(u)
        elif _g(u) > _rhs(u):
            g[u] = _rhs(u)
            for s in _neighbours(u):
                _update_vertex(s)
        else:
            g[u] = INF
            _update_vertex(u)
            for s in _neighbours(u):
                _update_vertex(s)

        explored += 1

        # Collect frontier pixels (every 3rd for manageable data volume)
        if explored % 3 == 0:
            frontier_batch.append(u)

        if explored % emit_every == 0:
            yield {"type": "progress", "explored": explored, "open_size": len(heap)}

        if len(frontier_batch) >= 150:
            yield {"type": "frontier_pixels", "pixels": frontier_batch[:]}
            frontier_batch.clear()

    # Flush remaining frontier
    if frontier_batch:
        yield {"type": "frontier_pixels", "pixels": frontier_batch[:]}
        frontier_batch.clear()

    # Extract path from start → goal by greedy successor following
    if _g(start) >= INF:
        yield {"type": "no_path"}
        return

    path: list[tuple[int, int]] = [start]
    current = start
    max_steps = rows * cols

    while current != end and max_steps > 0:
        max_steps -= 1
        best_next: Optional[tuple[int, int]] = None
        best_val = INF

        for s in _neighbours(current):
            c = _cost(current, s)
            if c < INF:
                total = c + _g(s)
                if total < best_val:
                    best_val = total
                    best_next = s

        if best_next is None:
            yield {"type": "no_path"}
            return

        path.append(best_next)
        current = best_next

    if current == end:
        yield {"type": "done", "path": path}
    else:
        yield {"type": "no_path"}
