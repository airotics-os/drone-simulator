//! A* and D* Lite on an 8-connected weighted grid.
//!
//! Both are direct ports of the Python generators (`_astar_generator`,
//! `dstar_lite_generator` / `DStarLite`): the same costs, heuristic,
//! tie-breaking (insertion counter) and event cadence, so the expanded
//! frontier and the returned path are identical. Weight 0 = blocked;
//! otherwise moving into a cell costs `step * weight`.

use std::cmp::{Ordering, Reverse};
use std::collections::BinaryHeap;

use crate::grid::Grid;

// The Python planner's literal (not f64::consts::SQRT_2): keeps path costs and
// tie-breaking identical.
#[allow(clippy::approx_constant)]
const SQRT2: f64 = 1.41421356;
/// 8-directional moves (dr, dc, base cost), in the Python order.
const DIRS: [(i64, i64, f64); 8] = [
    (-1, 0, 1.0),
    (1, 0, 1.0),
    (0, -1, 1.0),
    (0, 1, 1.0),
    (-1, -1, SQRT2),
    (-1, 1, SQRT2),
    (1, -1, SQRT2),
    (1, 1, SQRT2),
];
const INF: f64 = f64::INFINITY;

pub type Cell = (usize, usize);

/// Search progress, in the order the Python generators yielded it.
pub enum SearchEvent<'a> {
    Progress { explored: u64, open_size: usize },
    Frontier(&'a [Cell]),
}

/// Total order for finite-or-infinite costs (never NaN here).
#[derive(Clone, Copy)]
struct F(f64);
impl PartialEq for F {
    fn eq(&self, o: &Self) -> bool {
        self.cmp(o) == Ordering::Equal
    }
}
impl Eq for F {}
impl PartialOrd for F {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for F {
    fn cmp(&self, o: &Self) -> Ordering {
        self.0.total_cmp(&o.0)
    }
}

/// Octile distance (consistent and admissible for 8-dir grids).
#[inline]
fn octile(ar: usize, ac: usize, br: usize, bc: usize) -> f64 {
    let dr = ar.abs_diff(br);
    let dc = ac.abs_diff(bc);
    dr.max(dc) as f64 + (SQRT2 - 1.0) * dr.min(dc) as f64
}

#[inline]
fn neighbours(
    rows: usize,
    cols: usize,
    r: usize,
    c: usize,
) -> impl Iterator<Item = (usize, usize, f64)> {
    DIRS.iter().filter_map(move |&(dr, dc, cost)| {
        let (nr, nc) = (r as i64 + dr, c as i64 + dc);
        (nr >= 0 && nr < rows as i64 && nc >= 0 && nc < cols as i64).then_some((
            nr as usize,
            nc as usize,
            cost,
        ))
    })
}

/// Batches every 3rd expanded cell and flushes at 150, like the Python code.
struct Frontier {
    batch: Vec<Cell>,
}
impl Frontier {
    fn new() -> Self {
        Self {
            batch: Vec::with_capacity(150),
        }
    }
}

/// A* from `start` to `end`. `on_event` returning `false` cancels the search.
/// Returns the (row, col) path, or `None` when unreachable or cancelled.
pub fn astar(
    weights: &Grid<i32>,
    start: Cell,
    end: Cell,
    emit_every: u64,
    mut on_event: impl FnMut(SearchEvent) -> bool,
) -> Option<Vec<Cell>> {
    let (rows, cols) = (weights.rows, weights.cols);
    let idx = |r: usize, c: usize| r * cols + c;
    let h = |r: usize, c: usize| octile(r, c, end.0, end.1);

    let mut g = vec![INF; rows * cols];
    let mut parent = vec![u32::MAX; rows * cols];
    g[idx(start.0, start.1)] = 0.0;

    let mut counter: u64 = 0;
    let mut open: BinaryHeap<Reverse<(F, u64, usize, usize)>> = BinaryHeap::new();
    open.push(Reverse((F(h(start.0, start.1)), 0, start.0, start.1)));

    let mut explored: u64 = 0;
    let mut frontier = Frontier::new();

    while let Some(Reverse((F(f), _, r, c))) = open.pop() {
        // Stale entry check
        if f > g[idx(r, c)] + h(r, c) + 1e-9 {
            continue;
        }
        if (r, c) == end {
            if !frontier.batch.is_empty() && !on_event(SearchEvent::Frontier(&frontier.batch)) {
                return None;
            }
            let mut path = Vec::new();
            let mut node = idx(r, c);
            while parent[node] != u32::MAX {
                path.push((node / cols, node % cols));
                node = parent[node] as usize;
            }
            path.push(start);
            path.reverse();
            return Some(path);
        }

        explored += 1;
        if explored.is_multiple_of(3) {
            frontier.batch.push((r, c));
        }
        if explored.is_multiple_of(emit_every)
            && !on_event(SearchEvent::Progress {
                explored,
                open_size: open.len(),
            })
        {
            return None;
        }
        if frontier.batch.len() >= 150 {
            if !on_event(SearchEvent::Frontier(&frontier.batch)) {
                return None;
            }
            frontier.batch.clear();
        }

        let gc = g[idx(r, c)];
        for (nr, nc, step) in neighbours(rows, cols, r, c) {
            let w = weights.get(nr, nc);
            if w > 0 {
                let ng = gc + step * w as f64;
                let ni = idx(nr, nc);
                if ng < g[ni] - 1e-9 {
                    g[ni] = ng;
                    parent[ni] = idx(r, c) as u32;
                    counter += 1;
                    open.push(Reverse((F(ng + h(nr, nc)), counter, nr, nc)));
                }
            }
        }
    }
    None
}

type Key = (F, F);

/// D* Lite (Koenig & Likhachev 2002), searching goal → start, with
/// incremental replanning after cost changes or a start move.
pub struct DStarLite {
    rows: usize,
    cols: usize,
    weights: Grid<i32>,
    start: Cell,
    goal: Cell,
    km: f64,
    g: Vec<f64>,
    rhs: Vec<f64>,
    heap: BinaryHeap<Reverse<(Key, u64, usize)>>,
    counter: u64,
    in_queue: Vec<bool>,
}

impl DStarLite {
    pub fn new(weights: Grid<i32>, start: Cell, goal: Cell) -> Self {
        let n = weights.rows * weights.cols;
        let mut s = Self {
            rows: weights.rows,
            cols: weights.cols,
            weights,
            start,
            goal,
            km: 0.0,
            g: vec![INF; n],
            rhs: vec![INF; n],
            heap: BinaryHeap::new(),
            counter: 0,
            in_queue: vec![false; n],
        };
        let gi = s.idx(goal);
        s.rhs[gi] = 0.0;
        s.insert(gi);
        s
    }

    #[inline]
    fn idx(&self, c: Cell) -> usize {
        c.0 * self.cols + c.1
    }
    #[inline]
    fn cell(&self, i: usize) -> Cell {
        (i / self.cols, i % self.cols)
    }

    fn key(&self, i: usize) -> Key {
        let mn = self.g[i].min(self.rhs[i]);
        let (r, c) = self.cell(i);
        (
            F(mn + octile(self.start.0, self.start.1, r, c) + self.km),
            F(mn),
        )
    }

    fn insert(&mut self, i: usize) {
        let k = self.key(i);
        self.counter += 1;
        self.heap.push(Reverse((k, self.counter, i)));
        self.in_queue[i] = true;
    }

    /// Cost of moving from `a` into neighbour `b` (INF if `b` is blocked).
    #[inline]
    fn cost(&self, a: Cell, b: Cell) -> f64 {
        let w = self.weights.get(b.0, b.1);
        if w == 0 {
            return INF;
        }
        let diag = a.0.abs_diff(b.0) + a.1.abs_diff(b.1) == 2;
        (if diag { SQRT2 } else { 1.0 }) * w as f64
    }

    fn update_vertex(&mut self, ui: usize) {
        let u = self.cell(ui);
        if u != self.goal {
            let mut best = INF;
            for (nr, nc, _) in neighbours(self.rows, self.cols, u.0, u.1) {
                let c = self.cost(u, (nr, nc));
                if c < INF {
                    let val = c + self.g[nr * self.cols + nc];
                    if val < best {
                        best = val;
                    }
                }
            }
            self.rhs[ui] = best;
        }
        self.in_queue[ui] = false;
        if self.g[ui] != self.rhs[ui] {
            self.insert(ui);
        }
    }

    fn update_neighbours(&mut self, u: Cell) {
        for (nr, nc, _) in neighbours(self.rows, self.cols, u.0, u.1) {
            self.update_vertex(nr * self.cols + nc);
        }
    }

    /// Expands until the start is locally consistent. `on_event` returning
    /// `false` cancels (returns `false`).
    pub fn compute_shortest_path(
        &mut self,
        emit_every: u64,
        mut on_event: impl FnMut(SearchEvent) -> bool,
    ) -> bool {
        let si = self.idx(self.start);
        let mut explored: u64 = 0;
        let mut frontier = Frontier::new();
        while let Some(&Reverse((top_key, _, top))) = self.heap.peek() {
            if top_key >= self.key(si) && self.g[si] == self.rhs[si] {
                break;
            }
            self.heap.pop();
            if !self.in_queue[top] {
                continue; // stale
            }
            self.in_queue[top] = false;

            let u = self.cell(top);
            let k_new = self.key(top);
            if top_key < k_new {
                self.insert(top);
            } else if self.g[top] > self.rhs[top] {
                self.g[top] = self.rhs[top];
                self.update_neighbours(u);
            } else {
                self.g[top] = INF;
                self.update_vertex(top);
                self.update_neighbours(u);
            }

            explored += 1;
            if explored.is_multiple_of(3) {
                frontier.batch.push(u);
            }
            if explored.is_multiple_of(emit_every)
                && !on_event(SearchEvent::Progress {
                    explored,
                    open_size: self.heap.len(),
                })
            {
                return false;
            }
            if frontier.batch.len() >= 150 {
                if !on_event(SearchEvent::Frontier(&frontier.batch)) {
                    return false;
                }
                frontier.batch.clear();
            }
        }
        // Flush the last partial frontier batch.
        frontier.batch.is_empty() || on_event(SearchEvent::Frontier(&frontier.batch))
    }

    /// Greedy start → goal walk over g-values; `None` if unreachable.
    pub fn extract_path(&self) -> Option<Vec<Cell>> {
        if self.g[self.idx(self.start)] >= INF {
            return None;
        }
        let mut path = vec![self.start];
        let mut current = self.start;
        let mut max_steps = self.rows * self.cols;
        while current != self.goal && max_steps > 0 {
            max_steps -= 1;
            let mut best: Option<Cell> = None;
            let mut best_cost = INF;
            for (nr, nc, _) in neighbours(self.rows, self.cols, current.0, current.1) {
                let c = self.cost(current, (nr, nc));
                if c < INF {
                    let total = c + self.g[nr * self.cols + nc];
                    if total < best_cost {
                        best_cost = total;
                        best = Some((nr, nc));
                    }
                }
            }
            let next = best?;
            path.push(next);
            current = next;
        }
        (current == self.goal).then_some(path)
    }

    pub fn weights(&self) -> &Grid<i32> {
        &self.weights
    }

    fn update_cost(&mut self, r: usize, c: usize, w: i32) {
        if self.weights.get(r, c) == w {
            return;
        }
        self.weights.set(r, c, w);
        let i = r * self.cols + c;
        self.update_vertex(i);
        self.update_neighbours((r, c));
    }

    /// Incremental replan after the start moved and/or cells changed weight.
    /// Applies cost changes and a moved start, then repairs the search.
    /// `None` when there is no path or `on_event` cancelled the search (the
    /// planner is then incomplete and should be discarded).
    pub fn replan(
        &mut self,
        new_start: Cell,
        changes: &[(usize, usize, i32)],
        on_event: impl FnMut(SearchEvent) -> bool,
    ) -> Option<Vec<Cell>> {
        self.km += octile(self.start.0, self.start.1, new_start.0, new_start.1);
        self.start = new_start;
        for &(r, c, w) in changes {
            self.update_cost(r, c, w);
        }
        if !self.compute_shortest_path(u64::MAX, on_event) {
            return None;
        }
        self.extract_path()
    }

    /// Approximate memory held (per-cell state plus the open list), for
    /// bounding the session cache.
    pub fn memory_bytes(&self) -> usize {
        let per_cell = 8 + 8 + 1 + 4; // g, rhs, in_queue, weight
        self.g.len() * per_cell
            + self.heap.capacity() * std::mem::size_of::<Reverse<(Key, u64, usize)>>()
    }
}

/// Exact path cost under the search's cost model (for tests and parity).
pub fn path_cost(weights: &Grid<i32>, path: &[Cell], diag: f64) -> f64 {
    path.windows(2)
        .map(|p| {
            let d = p[0].0.abs_diff(p[1].0) + p[0].1.abs_diff(p[1].1) == 2;
            (if d { diag } else { 1.0 }) * weights.get(p[1].0, p[1].1) as f64
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid(rows: &[&str]) -> Grid<i32> {
        let cols = rows[0].len();
        let data = rows
            .iter()
            .flat_map(|r| {
                r.chars().map(|ch| {
                    if ch == '#' {
                        0
                    } else {
                        ch.to_digit(10).unwrap() as i32
                    }
                })
            })
            .collect();
        Grid::new(rows.len(), cols, data)
    }

    #[test]
    fn astar_and_dstar_agree_on_cost() {
        let w = grid(&["1111111", "1###111", "1119#11", "11#1#11", "1111111"]);
        let (s, e) = ((0, 0), (4, 6));
        let a = astar(&w, s, e, 2000, |_| true).unwrap();
        let mut d = DStarLite::new(w.clone(), s, e);
        assert!(d.compute_shortest_path(2000, |_| true));
        let dp = d.extract_path().unwrap();
        assert_eq!(a.first(), Some(&s));
        assert_eq!(a.last(), Some(&e));
        assert_eq!(dp.last(), Some(&e));
        assert!((path_cost(&w, &a, SQRT2) - path_cost(&w, &dp, SQRT2)).abs() < 1e-9);
        assert!(a.iter().all(|&(r, c)| w.get(r, c) > 0 || (r, c) == s));
    }

    #[test]
    fn blocked_has_no_path() {
        let w = grid(&["1#1", "1#1", "1#1"]);
        assert!(astar(&w, (0, 0), (0, 2), 2000, |_| true).is_none());
        let mut d = DStarLite::new(w, (0, 0), (0, 2));
        d.compute_shortest_path(2000, |_| true);
        assert!(d.extract_path().is_none());
    }

    #[test]
    fn dstar_replans_around_new_block() {
        let w = grid(&["11111", "11111", "11111"]);
        let mut d = DStarLite::new(w, (1, 0), (1, 4));
        d.compute_shortest_path(2000, |_| true);
        let before = d.extract_path().unwrap();
        assert_eq!(before.len(), 5);
        let after = d.replan((1, 0), &[(1, 2, 0)], |_| true).unwrap();
        assert!(!after.contains(&(1, 2)));
        assert_eq!(after.last(), Some(&(1, 4)));
    }

    #[test]
    fn callback_false_cancels() {
        // Open 60×60 grid: thousands of expansions, so events fire early.
        let w = Grid::new(60, 60, vec![1; 3600]);
        let mut calls = 0;
        let cancelled = astar(&w, (0, 0), (59, 59), 2000, |_| {
            calls += 1;
            false
        });
        assert_eq!((cancelled, calls), (None, 1));
        let mut d = DStarLite::new(w, (0, 0), (59, 59));
        let mut calls = 0;
        let done = d.compute_shortest_path(2000, |_| {
            calls += 1;
            false
        });
        assert!(!done);
        assert_eq!(calls, 1);
    }

    #[test]
    fn start_equals_end() {
        let w = grid(&["111"]);
        assert_eq!(
            astar(&w, (0, 1), (0, 1), 2000, |_| true),
            Some(vec![(0, 1)])
        );
    }
}
