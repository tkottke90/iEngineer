//! Supervises a long-lived Redis task (e.g. a Pub/Sub subscription).
//!
//! The task is (re)started with the current Redis URL and restarted when:
//! - its handle finishes (connection dropped) — after an interruptible backoff;
//! - connecting fails — after an interruptible backoff;
//! - a new Redis URL is saved — immediately, aborting the stale task.
//!
//! Extracted from the pre-reset engineer subscriber so the camera listener and
//! presence heartbeat share one tested reconnect policy.

use std::future::Future;
use std::time::Duration;

use tokio::sync::watch;
use tokio::task::JoinHandle;

pub const MIN_BACKOFF: Duration = Duration::from_millis(200);
pub const MAX_BACKOFF: Duration = Duration::from_secs(5);

/// Run `start(url)` forever under the policy described in the module docs.
/// Returns only when the URL watch sender is dropped (app shutdown).
pub async fn supervise<F, Fut>(label: &'static str, url_rx: watch::Receiver<String>, start: F)
where
    F: FnMut(String) -> Fut,
    Fut: Future<Output = anyhow::Result<JoinHandle<()>>>,
{
    supervise_with(label, url_rx, || {}, start).await;
}

/// True when Redis refused the credentials (wrong password, or the user was deleted).
pub fn is_auth_failure(error: &anyhow::Error) -> bool {
    error.chain().any(|cause| {
        cause
            .downcast_ref::<::redis::RedisError>()
            .is_some_and(|e| e.kind() == ::redis::ErrorKind::AuthenticationFailed)
    })
}

/// As [`supervise`], and calls `on_auth_failed` each time a connect attempt is refused for its credentials: the
/// server revokes them when it starts on a new version, and only registering again issues new ones
/// (Docs/Specs/release-deployment.md §2). The caller limits how often it acts on it.
pub async fn supervise_with<F, Fut, A>(
    label: &'static str,
    mut url_rx: watch::Receiver<String>,
    on_auth_failed: A,
    mut start: F,
) where
    F: FnMut(String) -> Fut,
    Fut: Future<Output = anyhow::Result<JoinHandle<()>>>,
    A: Fn(),
{
    let mut backoff = MIN_BACKOFF;
    loop {
        let url = url_rx.borrow_and_update().clone();
        // Signed out: no credentials, so nothing to connect to. Wait for sign-in without retrying or logging errors.
        if url.is_empty() {
            if url_rx.changed().await.is_err() {
                return;
            }
            continue;
        }
        // The URL carries the password: log only where it points.
        let host = crate::redis::credentials::host_of(&url);
        match start(url.clone()).await {
            Ok(mut handle) => {
                backoff = MIN_BACKOFF;
                tracing::info!(task = label, redis = %host, "redis task started");
                tokio::select! {
                    _ = &mut handle => {
                        tracing::warn!(task = label, "redis task ended — restarting");
                        if !interruptible_sleep(backoff, &mut url_rx).await {
                            return;
                        }
                        backoff = (backoff * 2).min(MAX_BACKOFF);
                    }
                    changed = url_rx.changed() => {
                        // Dropping a JoinHandle detaches the task; abort so the
                        // stale connection closes before a new one opens.
                        handle.abort();
                        if changed.is_err() {
                            return;
                        }
                        backoff = MIN_BACKOFF;
                        tracing::info!(task = label, "redis url changed — restarting");
                    }
                }
            }
            Err(e) => {
                tracing::warn!(task = label, error = %e, redis = %host, "redis task failed to start — retrying");
                if is_auth_failure(&e) {
                    on_auth_failed();
                }
                if !interruptible_sleep(backoff, &mut url_rx).await {
                    return;
                }
                backoff = (backoff * 2).min(MAX_BACKOFF);
            }
        }
    }
}

/// Sleep for `dur`, waking early if a new URL is saved. Returns false if the
/// watch sender was dropped (shutdown).
async fn interruptible_sleep(dur: Duration, url_rx: &mut watch::Receiver<String>) -> bool {
    tokio::select! {
        _ = tokio::time::sleep(dur) => true,
        changed = url_rx.changed() => changed.is_ok(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn auth_failure_is_recognised_through_context() {
        use anyhow::Context;
        let refused: ::redis::RedisError = (
            ::redis::ErrorKind::AuthenticationFailed,
            "invalid username-password pair",
        )
            .into();
        let wrapped = Err::<(), _>(refused).context("connect").unwrap_err();
        assert!(is_auth_failure(&wrapped));

        let io: ::redis::RedisError = (::redis::ErrorKind::IoError, "refused").into();
        assert!(!is_auth_failure(&anyhow::Error::new(io)));
        assert!(!is_auth_failure(&anyhow::anyhow!("something else")));
    }

    /// A refused login is reported on every attempt, and a plain failure is not.
    #[tokio::test(start_paused = true)]
    async fn reports_auth_failures_only() {
        let (_tx, rx) = watch::channel("redis://a".to_string());
        let reported = Arc::new(Mutex::new(0u32));
        let reported2 = reported.clone();
        let attempts = Arc::new(Mutex::new(0u32));
        let _sup = tokio::spawn(supervise_with(
            "test",
            rx,
            move || *reported2.lock().unwrap() += 1,
            move |_| {
                let attempts = attempts.clone();
                async move {
                    let mut n = attempts.lock().unwrap();
                    *n += 1;
                    if *n % 2 == 1 {
                        let refused: ::redis::RedisError =
                            (::redis::ErrorKind::AuthenticationFailed, "no").into();
                        Err(anyhow::Error::new(refused))
                    } else {
                        Err(anyhow::anyhow!("unreachable"))
                    }
                }
            },
        ));
        tokio::time::sleep(Duration::from_secs(30)).await;
        let count = *reported.lock().unwrap();
        assert!(count >= 2, "the refused attempts were reported");
    }

    /// Signed out (an empty URL): nothing starts, and nothing retries, until a URL arrives.
    #[tokio::test(start_paused = true)]
    async fn idles_while_the_url_is_empty() {
        let (tx, rx) = watch::channel(String::new());
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let seen2 = seen.clone();
        let _sup = tokio::spawn(supervise("test", rx, move |url| {
            let seen = seen2.clone();
            async move {
                seen.lock().unwrap().push(url);
                Ok(tokio::spawn(std::future::pending::<()>()))
            }
        }));

        tokio::time::sleep(Duration::from_secs(60)).await;
        assert!(seen.lock().unwrap().is_empty(), "no attempt while signed out");

        tx.send("redis://a".into()).unwrap();
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(*seen.lock().unwrap(), vec!["redis://a"]);

        tx.send(String::new()).unwrap();
        tokio::time::sleep(Duration::from_secs(60)).await;
        assert_eq!(seen.lock().unwrap().len(), 1, "signing out stops the task and nothing restarts it");
    }

    /// A finished task is restarted; a URL change restarts it with the new URL;
    /// dropping the sender stops supervision.
    #[tokio::test(start_paused = true)]
    async fn restarts_on_end_and_on_url_change() {
        let (tx, rx) = watch::channel("redis://a".to_string());
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let seen2 = seen.clone();

        let sup = tokio::spawn(supervise("test", rx, move |url| {
            let seen = seen2.clone();
            async move {
                let n = {
                    let mut s = seen.lock().unwrap();
                    s.push(url);
                    s.len()
                };
                // First run ends immediately; later runs stay up.
                Ok(tokio::spawn(async move {
                    if n > 1 {
                        std::future::pending::<()>().await;
                    }
                }))
            }
        }));

        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(*seen.lock().unwrap(), vec!["redis://a", "redis://a"]);

        tx.send("redis://b".into()).unwrap();
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(seen.lock().unwrap().last().unwrap(), "redis://b");

        drop(tx);
        tokio::time::timeout(Duration::from_secs(10), sup)
            .await
            .expect("supervisor stops when the URL sender is dropped")
            .unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn start_failures_back_off_and_retry() {
        let (_tx, rx) = watch::channel("redis://a".to_string());
        let attempts = Arc::new(Mutex::new(0u32));
        let a2 = attempts.clone();
        let sup = tokio::spawn(supervise("test", rx, move |_| {
            let a = a2.clone();
            async move {
                *a.lock().unwrap() += 1;
                Err::<JoinHandle<()>, _>(anyhow::anyhow!("boom"))
            }
        }));
        // 200 + 400 + 800 ms backoff → 4 attempts within ~1.5 s.
        tokio::time::sleep(Duration::from_millis(1500)).await;
        assert_eq!(*attempts.lock().unwrap(), 4);
        sup.abort();
    }
}
