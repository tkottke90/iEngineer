//! Desktop sign-in (Docs/Specs/iracing-account-link.md §6): OIDC with PKCE through the system browser and a loopback
//! redirect, the refresh token in the OS keychain, and this client registered to the user over HTTPS. Tokens are only
//! used on these identity calls; telemetry stays on Redis.

pub mod callback;
pub mod identity;
pub mod pkce;
pub mod service;
pub mod store;

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

use crate::redis::credentials;
use crate::state::AppState;
use identity::RedisCredentials;
use identity::HttpIdentity;
use service::AccountService;
pub use service::AccountStatus;
use store::KeyringStore;

const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);
/// The least time between two registrations started by refused Redis credentials.
const REREGISTER_COOLDOWN: Duration = Duration::from_secs(30);

/// The account's live state, in `AppState`.
pub struct AccountRuntime {
    status: Mutex<AccountStatus>,
    /// Set while a sign-in waits for the browser; sending true cancels it.
    cancel: Mutex<Option<watch::Sender<bool>>>,
    /// When refused Redis credentials last started a registration.
    last_reregister: Mutex<Option<Instant>>,
    /// The signed-in account's `sub`; OBS control is tied to it.
    subject: Mutex<Option<String>>,
}

impl Default for AccountRuntime {
    fn default() -> Self {
        Self {
            status: Mutex::new(AccountStatus::SignedOut { message: None }),
            cancel: Mutex::new(None),
            last_reregister: Mutex::new(None),
            subject: Mutex::new(None),
        }
    }
}

impl AccountRuntime {
    pub fn subject(&self) -> Option<String> {
        self.subject.lock().ok().and_then(|s| s.clone())
    }

    pub fn status(&self) -> AccountStatus {
        self.status
            .lock()
            .map(|s| s.clone())
            .unwrap_or(AccountStatus::SignedOut { message: None })
    }
}

fn service() -> AccountService<HttpIdentity, KeyringStore> {
    AccountService::new(HttpIdentity::new(), KeyringStore)
}

/// Points the Redis tasks at the connection this status allows (Docs/Specs/client-redis-credentials.md §2): the
/// issued credentials once signed in, nothing when signed out. Unreachable or waiting leaves the current connection,
/// which Redis keeps open.
fn connect(app: &AppHandle, status: &AccountStatus, issued: Option<RedisCredentials>) {
    let url = match status {
        AccountStatus::SignedIn { .. } => match issued.as_ref().map(credentials::connection_url) {
            Some(Ok(url)) => url,
            Some(Err(e)) => {
                tracing::warn!(error = %e, "the server's Redis address is unusable");
                String::new()
            }
            None => String::new(),
        },
        AccountStatus::SignedOut { .. }
        | AccountStatus::NoServer
        | AccountStatus::Unsupported
        | AccountStatus::VersionMismatch { .. } => String::new(),
        AccountStatus::SigningIn | AccountStatus::Unreachable { .. } => return,
    };
    let state = app.state::<AppState>();
    if *state.redis_url_watch_tx.borrow() != url {
        let _ = state.redis_url_watch_tx.send(url);
    }
}

fn set(app: &AppHandle, status: AccountStatus) {
    if let Ok(mut current) = app.state::<AppState>().account.status.lock() {
        *current = status.clone();
    }
    let _ = app.emit("account://changed", status);
}

/// Records who is signed in, before the Redis tasks connect. Unreachable or waiting keeps what is known.
fn remember_subject(app: &AppHandle, status: &AccountStatus, subject: Option<String>) {
    if matches!(status, AccountStatus::SigningIn | AccountStatus::Unreachable { .. }) {
        return;
    }
    if let Some(subject) = &subject {
        crate::obs::account_signed_in(app, subject);
    }
    let state = app.state::<AppState>();
    if let Ok(mut current) = state.account.subject.lock() {
        *current = subject;
    }
    state.obs.settings_changed();
}

/// The saved server address and this client's id.
fn server_and_client(app: &AppHandle) -> (String, String) {
    let state = app.state::<AppState>();
    let config = state.config.lock().map(|c| c.clone()).unwrap_or_default();
    (config.server_url, config.client_id)
}

/// Refreshes the kept sign-in and registers this client again: at launch, on Retry and after the server changes.
pub async fn restore(app: AppHandle) {
    let (server, client_id) = server_and_client(&app);
    let accounts = service();
    let status = accounts.restore(&server, &client_id).await;
    tracing::info!(?status, "account restored");
    remember_subject(&app, &status, accounts.subject());
    connect(&app, &status, accounts.take_issued());
    set(&app, status);
}

/// Whether a registration may start now, and if so records that it did. `AccountRuntime` keeps the last time.
fn take_reregister_slot(last: &Mutex<Option<Instant>>, now: Instant) -> bool {
    let Ok(mut last) = last.lock() else { return false };
    if last.is_some_and(|at| now.duration_since(at) < REREGISTER_COOLDOWN) {
        return false;
    }
    *last = Some(now);
    true
}

/// Redis refused this client's credentials, which the server does when it starts on a new version
/// (Docs/Specs/release-deployment.md §2): register again, which issues new ones or says the versions differ. Only while
/// signed in, and at most every 30 seconds, since the Redis tasks retry far more often than that.
pub fn reregister_after_auth_failure(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !matches!(state.account.status(), AccountStatus::SignedIn { .. }) {
        return;
    }
    if !take_reregister_slot(&state.account.last_reregister, Instant::now()) {
        return;
    }
    tracing::warn!("redis refused the credentials; registering again");
    tauri::async_runtime::spawn(restore(app.clone()));
}

/// Opens the browser to sign in and waits for its redirect. Returns at once when a sign-in is already waiting.
pub async fn sign_in(app: AppHandle) {
    if app.state::<AppState>().account.status() == AccountStatus::SigningIn {
        return;
    }
    let (server, client_id) = server_and_client(&app);
    set(&app, AccountStatus::SigningIn);

    let (listener, port) = match callback::bind().await {
        Ok(bound) => bound,
        Err(e) => {
            return set(
                &app,
                AccountStatus::SignedOut {
                    message: Some(e.message()),
                },
            )
        }
    };
    let accounts = service();
    let plan = match accounts
        .begin_sign_in(&server, &format!("http://127.0.0.1:{port}/callback"))
        .await
    {
        Ok(plan) => plan,
        Err(status) => return set(&app, status),
    };

    let (cancel_tx, cancel_rx) = watch::channel(false);
    if let Ok(mut cancel) = app.state::<AppState>().account.cancel.lock() {
        *cancel = Some(cancel_tx);
    }
    if let Err(e) = open::that_detached(&plan.authorize_url) {
        return set(
            &app,
            AccountStatus::SignedOut {
                message: Some(format!("Couldn't open the browser: {e}")),
            },
        );
    }

    let code = callback::wait_for_code(listener, &plan.state, cancel_rx, SIGN_IN_TIMEOUT).await;
    if let Ok(mut cancel) = app.state::<AppState>().account.cancel.lock() {
        *cancel = None;
    }
    let status = match code {
        Ok(code) => {
            accounts
                .finish_sign_in(&server, &client_id, &plan, &code)
                .await
        }
        Err(callback::CallbackError::Cancelled) => AccountStatus::SignedOut { message: None },
        Err(e) => AccountStatus::SignedOut {
            message: Some(e.message()),
        },
    };
    tracing::info!(?status, "sign-in finished");
    remember_subject(&app, &status, accounts.subject());
    connect(&app, &status, accounts.take_issued());
    set(&app, status);
}

/// Stops a sign-in that is waiting for the browser.
pub fn cancel_sign_in(app: &AppHandle) {
    if let Ok(cancel) = app.state::<AppState>().account.cancel.lock() {
        if let Some(tx) = cancel.as_ref() {
            let _ = tx.send(true);
        }
    }
}

pub async fn sign_out(app: AppHandle) {
    let (server, client_id) = server_and_client(&app);
    let status = service().sign_out(&server, &client_id).await;
    remember_subject(&app, &status, None);
    connect(&app, &status, None);
    set(&app, status);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_registration_started_by_refused_credentials_waits_out_the_cooldown() {
        let last = Mutex::new(None);
        let start = Instant::now();
        assert!(take_reregister_slot(&last, start), "the first may go");
        assert!(!take_reregister_slot(&last, start + Duration::from_secs(5)));
        assert!(!take_reregister_slot(&last, start + Duration::from_secs(29)));
        assert!(take_reregister_slot(&last, start + Duration::from_secs(31)));
    }
}
