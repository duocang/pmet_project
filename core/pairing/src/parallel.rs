//! Small scoped-thread helpers.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::thread;

use crate::Result;

const MAX_THREADS: usize = 512;

fn worker_count(requested: usize, items: usize) -> usize {
    requested.min(items).clamp(1, MAX_THREADS)
}

/// Runs `job(state, i)` for `i` in `0..items`, handing out indices on demand.
///
/// Results come back in index order. Indices are claimed in increasing order and
/// a claimed job always finishes, so the reported error is that of the lowest
/// failing index whatever the thread count.
pub fn map<S, T, I, F>(threads: usize, items: usize, init: I, job: F) -> Result<Vec<T>>
where
    T: Send,
    I: Fn() -> S + Sync,
    F: Fn(&mut S, usize) -> Result<T> + Sync,
{
    let next = AtomicUsize::new(0);
    let failed = AtomicBool::new(false);
    let work = || {
        let mut state = init();
        let mut done = Vec::new();
        while !failed.load(Ordering::Relaxed) {
            let i = next.fetch_add(1, Ordering::Relaxed);
            if i >= items {
                break;
            }
            let result = job(&mut state, i);
            if result.is_err() {
                failed.store(true, Ordering::Relaxed);
            }
            done.push((i, result));
        }
        done
    };
    let workers = worker_count(threads, items);
    let mut done = if workers == 1 {
        work()
    } else {
        thread::scope(|scope| {
            let handles: Vec<_> = (0..workers)
                .filter_map(|_| thread::Builder::new().spawn_scoped(scope, work).ok())
                .collect();
            if handles.is_empty() {
                return Err("cannot start worker threads".to_string());
            }
            let mut all = Vec::with_capacity(items);
            for h in handles {
                all.extend(h.join().map_err(|_| "worker thread failed".to_string())?);
            }
            Ok(all)
        })?
    };
    done.sort_unstable_by_key(|&(i, _)| i);
    done.into_iter().map(|(_, r)| r).collect()
}

/// Builds the chunks `0..chunks` concurrently and passes them to `sink` in order.
/// Each worker is at most a couple of chunks ahead of the sink.
pub fn ordered<T, P, W>(threads: usize, chunks: usize, produce: P, mut sink: W) -> Result<()>
where
    T: Send,
    P: Fn(usize) -> T + Sync,
    W: FnMut(T) -> Result<()>,
{
    let workers = worker_count(threads, chunks);
    if workers == 1 {
        return (0..chunks).try_for_each(|c| sink(produce(c)));
    }
    thread::scope(|scope| {
        let produce = &produce;
        // The receivers live inside this closure: returning early drops them,
        // which unblocks and stops the producers before the scope joins them.
        let mut queues = Vec::with_capacity(workers);
        for w in 0..workers {
            let (tx, rx) = mpsc::sync_channel(2);
            thread::Builder::new()
                .spawn_scoped(scope, move || {
                    for c in (w..chunks).step_by(workers) {
                        if tx.send(produce(c)).is_err() {
                            break;
                        }
                    }
                })
                .map_err(|e| format!("cannot start worker threads: {e}"))?;
            queues.push(rx);
        }
        for c in 0..chunks {
            let chunk = queues[c % workers]
                .recv()
                .map_err(|_| "worker thread failed".to_string())?;
            sink(chunk)?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_keeps_order_and_reports_first_error() {
        for threads in [1, 4, 64] {
            let ok = map(threads, 100, || (), |_, i| Ok(i * 2)).unwrap();
            assert_eq!(ok, (0..100).map(|i| i * 2).collect::<Vec<_>>());
            let err = map(
                threads,
                100,
                || (),
                |_, i| {
                    if i % 30 == 29 {
                        Err(i.to_string())
                    } else {
                        Ok(())
                    }
                },
            );
            assert_eq!(err.unwrap_err(), "29");
        }
        assert!(map(4, 0, || (), |_, _| Ok(())).unwrap().is_empty());
    }

    #[test]
    fn ordered_delivers_in_order_and_stops_on_error() {
        for threads in [1, 3, 16] {
            let mut seen = Vec::new();
            ordered(
                threads,
                50,
                |c| c,
                |c| {
                    seen.push(c);
                    Ok(())
                },
            )
            .unwrap();
            assert_eq!(seen, (0..50).collect::<Vec<_>>());
            let r = ordered(
                threads,
                1000,
                |c| c,
                |c| {
                    if c == 5 {
                        Err("full".to_string())
                    } else {
                        Ok(())
                    }
                },
            );
            assert_eq!(r.unwrap_err(), "full");
        }
    }
}
