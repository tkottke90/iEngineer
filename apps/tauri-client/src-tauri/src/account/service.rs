//! The account state machine (Docs/Specs/iracing-account-link.md §6): restore at launch, sign in, sign out. HTTP and
//! the keychain sit behind traits; the browser and the loopback listener are the runtime's (`mod.rs`).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::identity::{
    CallError, DesktopConfig, Identity, IssuerMetadata, RedisCredentials, Tokens, CLIENT_VERSION,
};
use crate::redis::credentials::target_of;
use super::pkce;
use super::store::TokenStore;

/// What the Setup page shows. Mirrored by the `account://changed` event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "apps/tauri-client/src/generated/")]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum AccountStatus {
    /// No server address saved yet.
    NoServer,
    /// `message` says why, when it was not the user's own choice.
    SignedOut { message: Option<String> },
    /// Waiting for the browser.
    SigningIn,
    SignedIn {
        #[serde(rename = "displayName")]
        display_name: String,
        /// `host:port as <user>` of the Redis credentials the server issued; null when it has no Redis address for
        /// clients, so nothing publishes.
        #[serde(rename = "redisTarget")]
        redis_target: Option<String>,
    },
    /// The server or the provider did not answer; signing in may still be valid.
    Unreachable { message: String },
    /// The server has desktop sign-in turned off.
    Unsupported,
    /// This app and the server are on different major versions: nothing is published until one is updated
    /// (Docs/Specs/release-deployment.md §2). The sign-in is kept.
    #[serde(rename_all = "camelCase")]
    VersionMismatch {
        server_version: String,
        client_version: String,
    },
}

impl AccountStatus {
    fn signed_out(message: impl Into<String>) -> Self {
        Self::SignedOut {
            message: Some(message.into()),
        }
    }
}

/// One sign-in in progress: what the browser opens and what the code exchange needs.
#[derive(Debug, Clone, PartialEq)]
pub struct SignInPlan {
    pub authorize_url: String,
    pub redirect_uri: String,
    pub verifier: String,
    pub state: String,
    pub token_endpoint: String,
    /// The provider's client id.
    pub oidc_client_id: String,
}

pub struct AccountService<I, S> {
    pub identity: I,
    pub store: S,
    /// The Redis credentials the last registration issued; kept out of `AccountStatus`, which is logged and emitted.
    issued: std::sync::Mutex<Option<RedisCredentials>>,
    /// The account the last successful registration was for (the token's `sub`).
    subject: std::sync::Mutex<Option<String>>,
}

fn failure(error: CallError) -> AccountStatus {
    match error {
        CallError::Unreachable(message) => AccountStatus::Unreachable { message },
        CallError::Refused(message) => AccountStatus::signed_out(message),
        CallError::InvalidGrant => {
            AccountStatus::signed_out("Your sign-in has expired. Sign in again.")
        }
        CallError::VersionMismatch { server_version } => AccountStatus::VersionMismatch {
            server_version,
            client_version: CLIENT_VERSION.to_string(),
        },
    }
}

impl<I, S> AccountService<I, S> {
    pub fn new(identity: I, store: S) -> Self {
        Self {
            identity,
            store,
            issued: std::sync::Mutex::new(None),
            subject: std::sync::Mutex::new(None),
        }
    }

    /// The Redis credentials the last successful registration issued, once; None when there were none.
    pub fn take_issued(&self) -> Option<RedisCredentials> {
        self.issued.lock().ok().and_then(|mut i| i.take())
    }
}

impl<I, S> AccountService<I, S> {
    /// Whose sign-in the last successful registration used.
    pub fn subject(&self) -> Option<String> {
        self.subject.lock().ok().and_then(|s| s.clone())
    }
}

/// The `sub` claim of an access token. Not verified here: the server does that; this only tells accounts apart.
pub fn subject_of(access_token: &str) -> Option<String> {
    use base64::Engine;
    let payload = access_token.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload.trim_end_matches('='))
        .ok()?;
    let claims: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    claims.get("sub")?.as_str().filter(|s| !s.is_empty()).map(str::to_string)
}

impl<I: Identity, S: TokenStore> AccountService<I, S> {
    /// The server's provider and its endpoints; `Ok(None)` when desktop sign-in is off.
    async fn discover(
        &self,
        server: &str,
    ) -> Result<Option<(DesktopConfig, IssuerMetadata)>, AccountStatus> {
        let Some(desktop) = self
            .identity
            .desktop_config(server)
            .await
            .map_err(failure)?
        else {
            return Ok(None);
        };
        let metadata = self
            .identity
            .issuer_metadata(&desktop.issuer)
            .await
            .map_err(failure)?;
        Ok(Some((desktop, metadata)))
    }

    /// Keeps a rotated refresh token; a provider may hand out a new one on every refresh.
    fn keep(&self, server: &str, tokens: &Tokens) {
        if let Some(refresh) = &tokens.refresh_token {
            if let Err(e) = self.store.set(server, refresh) {
                tracing::warn!(error = %e, "refresh token not kept; the next launch will ask to sign in");
            }
        }
    }

    /// Registers this client; a definite no forgets the sign-in, so the user is asked again.
    async fn register(
        &self,
        server: &str,
        client_id: &str,
        access_token: &str,
        interactive: bool,
    ) -> AccountStatus {
        match self
            .identity
            .register(server, client_id, access_token, interactive)
            .await
        {
            Ok(registration) => {
                let redis_target = registration.redis.as_ref().map(target_of);
                if let Ok(mut subject) = self.subject.lock() {
                    *subject = subject_of(access_token);
                }
                if let Ok(mut issued) = self.issued.lock() {
                    *issued = registration.redis;
                }
                AccountStatus::SignedIn {
                    display_name: registration.display_name,
                    redis_target,
                }
            }
            Err(CallError::Unreachable(message)) => AccountStatus::Unreachable { message },
            // The sign-in is fine; the versions are not. Keep the token so an update needs no new sign-in.
            Err(mismatch @ CallError::VersionMismatch { .. }) => failure(mismatch),
            Err(other) => {
                let _ = self.store.delete(server);
                failure(other)
            }
        }
    }

    /// At launch: refresh the kept sign-in and register again. Registering is idempotent, so this also repairs a server
    /// that lost the row.
    pub async fn restore(&self, server: &str, client_id: &str) -> AccountStatus {
        if server.is_empty() {
            return AccountStatus::NoServer;
        }
        let token = match self.store.get(server) {
            Ok(Some(token)) => token,
            Ok(None) => return AccountStatus::SignedOut { message: None },
            Err(e) => return AccountStatus::signed_out(e),
        };
        let (desktop, metadata) = match self.discover(server).await {
            Ok(Some(found)) => found,
            Ok(None) => return AccountStatus::Unsupported,
            Err(status) => return status,
        };
        let tokens = match self
            .identity
            .refresh(&metadata.token_endpoint, &desktop.client_id, &token)
            .await
        {
            Ok(tokens) => tokens,
            Err(error) => {
                if error == CallError::InvalidGrant {
                    let _ = self.store.delete(server);
                }
                return failure(error);
            }
        };
        self.keep(server, &tokens);
        self.register(server, client_id, &tokens.access_token, false)
            .await
    }

    /// Discovers the provider and builds the authorize URL for a browser redirected to `redirect_uri`.
    pub async fn begin_sign_in(
        &self,
        server: &str,
        redirect_uri: &str,
    ) -> Result<SignInPlan, AccountStatus> {
        if server.is_empty() {
            return Err(AccountStatus::NoServer);
        }
        let (desktop, metadata) = self
            .discover(server)
            .await?
            .ok_or(AccountStatus::Unsupported)?;
        let verifier = pkce::random_token();
        let state = pkce::random_token();
        let authorize_url = pkce::authorize_url(
            &metadata.authorization_endpoint,
            &desktop.client_id,
            redirect_uri,
            &verifier,
            &state,
        )
        .map_err(AccountStatus::signed_out)?;
        Ok(SignInPlan {
            authorize_url,
            redirect_uri: redirect_uri.to_string(),
            verifier,
            state,
            token_endpoint: metadata.token_endpoint,
            oidc_client_id: desktop.client_id,
        })
    }

    /// Exchanges the browser's code, keeps the refresh token, and registers this client.
    pub async fn finish_sign_in(
        &self,
        server: &str,
        client_id: &str,
        plan: &SignInPlan,
        code: &str,
    ) -> AccountStatus {
        let tokens = match self
            .identity
            .exchange_code(
                &plan.token_endpoint,
                &plan.oidc_client_id,
                code,
                &plan.verifier,
                &plan.redirect_uri,
            )
            .await
        {
            Ok(tokens) => tokens,
            Err(error) => return failure(error),
        };
        if tokens.refresh_token.is_none() {
            tracing::warn!("the provider issued no refresh token; is offline_access allowed? The next launch will ask to sign in");
        }
        self.keep(server, &tokens);
        self.register(server, client_id, &tokens.access_token, true)
            .await
    }

    /// Unregisters this client and revokes the refresh token, both best effort, then forgets the sign-in.
    pub async fn sign_out(&self, server: &str, client_id: &str) -> AccountStatus {
        if let Ok(Some(token)) = self.store.get(server) {
            if let Ok(Some((desktop, metadata))) = self.discover(server).await {
                if let Ok(tokens) = self
                    .identity
                    .refresh(&metadata.token_endpoint, &desktop.client_id, &token)
                    .await
                {
                    let _ = self
                        .identity
                        .unregister(server, client_id, &tokens.access_token)
                        .await;
                    let current = tokens.refresh_token.unwrap_or(token);
                    if let Some(endpoint) = &metadata.revocation_endpoint {
                        let _ = self
                            .identity
                            .revoke(endpoint, &desktop.client_id, &current)
                            .await;
                    }
                }
            }
        }
        let _ = self.store.delete(server);
        AccountStatus::SignedOut { message: None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_subject_is_read_from_the_access_token() {
        // {"sub":"jane"}
        assert_eq!(subject_of("h.eyJzdWIiOiJqYW5lIn0.s"), Some("jane".into()));
        for bad in ["", "opaque", "h.!!!.s", "h.e30.s"] {
            assert_eq!(subject_of(bad), None, "{bad}");
        }
    }
    use crate::account::identity::Registration;
    use std::collections::HashMap;
    use std::sync::Mutex;

    const SERVER: &str = "https://iengineer.example";
    const CLIENT: &str = "6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f";

    /// Answers each call from its field and records the calls in order.
    struct FakeIdentity {
        desktop: Result<Option<DesktopConfig>, CallError>,
        metadata: Result<IssuerMetadata, CallError>,
        exchange: Result<Tokens, CallError>,
        refresh: Result<Tokens, CallError>,
        register: Result<Registration, CallError>,
        calls: Mutex<Vec<String>>,
    }

    impl Default for FakeIdentity {
        fn default() -> Self {
            Self {
                desktop: Ok(Some(DesktopConfig {
                    issuer: "https://auth.example/o/desk/".into(),
                    client_id: "desk".into(),
                })),
                metadata: Ok(IssuerMetadata {
                    authorization_endpoint: "https://auth.example/o/authorize/".into(),
                    token_endpoint: "https://auth.example/o/token/".into(),
                    revocation_endpoint: Some("https://auth.example/o/revoke/".into()),
                }),
                exchange: Ok(Tokens {
                    access_token: "at-1".into(),
                    refresh_token: Some("rt-1".into()),
                }),
                refresh: Ok(Tokens {
                    access_token: "at-2".into(),
                    refresh_token: Some("rt-2".into()),
                }),
                register: Ok(Registration {
                    display_name: "Jane Doe".into(),
                    redis: Some(issued()),
                }),
                calls: Mutex::new(Vec::new()),
            }
        }
    }

    impl FakeIdentity {
        fn log(&self, call: String) {
            self.calls.lock().unwrap().push(call);
        }
        fn calls(&self) -> Vec<String> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl Identity for FakeIdentity {
        async fn desktop_config(&self, server: &str) -> Result<Option<DesktopConfig>, CallError> {
            self.log(format!("desktop {server}"));
            self.desktop.clone()
        }
        async fn issuer_metadata(&self, issuer: &str) -> Result<IssuerMetadata, CallError> {
            self.log(format!("metadata {issuer}"));
            self.metadata.clone()
        }
        async fn exchange_code(
            &self,
            endpoint: &str,
            client: &str,
            code: &str,
            verifier: &str,
            redirect: &str,
        ) -> Result<Tokens, CallError> {
            self.log(format!(
                "exchange {endpoint} {client} {code} {} {redirect}",
                verifier.len()
            ));
            self.exchange.clone()
        }
        async fn refresh(
            &self,
            endpoint: &str,
            client: &str,
            token: &str,
        ) -> Result<Tokens, CallError> {
            self.log(format!("refresh {endpoint} {client} {token}"));
            self.refresh.clone()
        }
        async fn revoke(&self, endpoint: &str, client: &str, token: &str) -> Result<(), CallError> {
            self.log(format!("revoke {endpoint} {client} {token}"));
            Ok(())
        }
        async fn register(
            &self,
            server: &str,
            client: &str,
            token: &str,
            interactive: bool,
        ) -> Result<Registration, CallError> {
            // Only a person signing in may bring back a client removed on the web, so the log tells them apart.
            let how = if interactive { " sign-in" } else { "" };
            self.log(format!("register {server} {client} {token}{how}"));
            self.register.clone()
        }
        async fn unregister(
            &self,
            server: &str,
            client: &str,
            token: &str,
        ) -> Result<(), CallError> {
            self.log(format!("unregister {server} {client} {token}"));
            Ok(())
        }
    }

    #[derive(Default)]
    struct FakeStore(Mutex<HashMap<String, String>>);

    impl FakeStore {
        fn with(server: &str, token: &str) -> Self {
            let store = Self::default();
            store.0.lock().unwrap().insert(server.into(), token.into());
            store
        }
        fn token(&self, server: &str) -> Option<String> {
            self.0.lock().unwrap().get(server).cloned()
        }
    }

    impl TokenStore for FakeStore {
        fn get(&self, server: &str) -> Result<Option<String>, String> {
            Ok(self.token(server))
        }
        fn set(&self, server: &str, token: &str) -> Result<(), String> {
            self.0.lock().unwrap().insert(server.into(), token.into());
            Ok(())
        }
        fn delete(&self, server: &str) -> Result<(), String> {
            self.0.lock().unwrap().remove(server);
            Ok(())
        }
    }

    fn issued() -> RedisCredentials {
        RedisCredentials {
            url: "redis://homelab:6379".into(),
            username: "client-6f1c".into(),
            password: "pw".into(),
        }
    }

    fn service(
        identity: FakeIdentity,
        store: FakeStore,
    ) -> AccountService<FakeIdentity, FakeStore> {
        AccountService::new(identity, store)
    }

    fn plan() -> SignInPlan {
        SignInPlan {
            authorize_url: "https://auth.example/o/authorize/?…".into(),
            redirect_uri: "http://127.0.0.1:53111/callback".into(),
            verifier: "v".repeat(43),
            state: "s".into(),
            token_endpoint: "https://auth.example/o/token/".into(),
            oidc_client_id: "desk".into(),
        }
    }

    // ── restore ──────────────────────────────────────────────────────────────

    #[tokio::test]
    async fn restore_without_a_server_asks_for_one() {
        let s = service(FakeIdentity::default(), FakeStore::default());
        assert_eq!(s.restore("", CLIENT).await, AccountStatus::NoServer);
        assert!(s.identity.calls().is_empty());
    }

    #[tokio::test]
    async fn restore_without_a_kept_sign_in_is_signed_out_without_calling_anyone() {
        let s = service(FakeIdentity::default(), FakeStore::default());
        assert_eq!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::SignedOut { message: None }
        );
        assert!(s.identity.calls().is_empty());
    }

    #[tokio::test]
    async fn restore_refreshes_registers_and_keeps_the_rotated_token() {
        let s = service(FakeIdentity::default(), FakeStore::with(SERVER, "rt-0"));
        assert_eq!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::SignedIn {
                display_name: "Jane Doe".into(),
                redis_target: Some("homelab:6379 as client-6f1c".into()),
            }
        );
        assert_eq!(
            s.identity.calls(),
            vec![
                format!("desktop {SERVER}"),
                "metadata https://auth.example/o/desk/".to_string(),
                "refresh https://auth.example/o/token/ desk rt-0".to_string(),
                format!("register {SERVER} {CLIENT} at-2"),
            ]
        );
        assert_eq!(s.store.token(SERVER).as_deref(), Some("rt-2"));
    }

    #[tokio::test]
    async fn restore_with_a_revoked_token_signs_out_and_forgets_it() {
        let identity = FakeIdentity {
            refresh: Err(CallError::InvalidGrant),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert_eq!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::SignedOut {
                message: Some("Your sign-in has expired. Sign in again.".into())
            }
        );
        assert_eq!(s.store.token(SERVER), None);
    }

    #[tokio::test]
    async fn restore_with_the_server_down_is_unreachable_and_keeps_the_token() {
        let identity = FakeIdentity {
            desktop: Err(CallError::Unreachable(
                "Can't reach iengineer.example".into(),
            )),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert_eq!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::Unreachable {
                message: "Can't reach iengineer.example".into()
            }
        );
        assert_eq!(s.store.token(SERVER).as_deref(), Some("rt-0"));
    }

    #[tokio::test]
    async fn restore_with_the_provider_down_is_unreachable_and_keeps_the_token() {
        let identity = FakeIdentity {
            refresh: Err(CallError::Unreachable(
                "The sign-in provider answered 503".into(),
            )),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert!(matches!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::Unreachable { .. }
        ));
        assert_eq!(s.store.token(SERVER).as_deref(), Some("rt-0"));
    }

    #[tokio::test]
    async fn restore_against_a_server_without_desktop_sign_in_is_unsupported() {
        let identity = FakeIdentity {
            desktop: Ok(None),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert_eq!(s.restore(SERVER, CLIENT).await, AccountStatus::Unsupported);
    }

    #[tokio::test]
    async fn restore_refused_by_the_server_signs_out_with_its_reason() {
        let identity = FakeIdentity {
            register: Err(CallError::Refused("Sign in to the web app first".into())),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert_eq!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::SignedOut {
                message: Some("Sign in to the web app first".into())
            }
        );
        assert_eq!(s.store.token(SERVER), None);
    }

    #[tokio::test]
    async fn restore_on_another_major_reports_the_mismatch_and_keeps_the_sign_in() {
        let identity = FakeIdentity {
            register: Err(CallError::VersionMismatch {
                server_version: "2.0.0".into(),
            }),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert_eq!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::VersionMismatch {
                server_version: "2.0.0".into(),
                client_version: CLIENT_VERSION.into(),
            }
        );
        assert_eq!(s.store.token(SERVER).as_deref(), Some("rt-2"), "the sign-in survives");
        assert_eq!(s.take_issued(), None, "no Redis credentials are kept");
    }

    #[tokio::test]
    async fn restore_with_registration_down_is_unreachable_and_keeps_the_token() {
        let identity = FakeIdentity {
            register: Err(CallError::Unreachable("The server answered 503".into())),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert!(matches!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::Unreachable { .. }
        ));
        assert_eq!(s.store.token(SERVER).as_deref(), Some("rt-2"));
    }

    // ── sign in ──────────────────────────────────────────────────────────────

    #[tokio::test]
    async fn begin_sign_in_builds_an_authorize_url_for_the_loopback_redirect() {
        let s = service(FakeIdentity::default(), FakeStore::default());
        let plan = s
            .begin_sign_in(SERVER, "http://127.0.0.1:53111/callback")
            .await
            .unwrap();
        let url = url::Url::parse(&plan.authorize_url).unwrap();
        let q: HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(q["client_id"], "desk");
        assert_eq!(q["redirect_uri"], "http://127.0.0.1:53111/callback");
        assert_eq!(q["state"], plan.state);
        assert_eq!(q["code_challenge"], pkce::challenge_for(&plan.verifier));
        assert_eq!(plan.token_endpoint, "https://auth.example/o/token/");
        assert_eq!(plan.oidc_client_id, "desk");
    }

    #[tokio::test]
    async fn begin_sign_in_against_a_server_without_desktop_sign_in_is_unsupported() {
        let identity = FakeIdentity {
            desktop: Ok(None),
            ..Default::default()
        };
        let s = service(identity, FakeStore::default());
        assert_eq!(
            s.begin_sign_in(SERVER, "http://127.0.0.1:1/callback").await,
            Err(AccountStatus::Unsupported)
        );
    }

    #[tokio::test]
    async fn begin_sign_in_without_a_server_asks_for_one() {
        let s = service(FakeIdentity::default(), FakeStore::default());
        assert_eq!(
            s.begin_sign_in("", "http://127.0.0.1:1/callback").await,
            Err(AccountStatus::NoServer)
        );
    }

    #[tokio::test]
    async fn finish_sign_in_exchanges_the_code_keeps_the_token_and_registers() {
        let s = service(FakeIdentity::default(), FakeStore::default());
        assert_eq!(
            s.finish_sign_in(SERVER, CLIENT, &plan(), "c0de").await,
            AccountStatus::SignedIn {
                display_name: "Jane Doe".into(),
                redis_target: Some("homelab:6379 as client-6f1c".into()),
            }
        );
        assert_eq!(
            s.identity.calls(),
            vec![
                "exchange https://auth.example/o/token/ desk c0de 43 http://127.0.0.1:53111/callback".to_string(),
                format!("register {SERVER} {CLIENT} at-1 sign-in"),
            ]
        );
        assert_eq!(s.store.token(SERVER).as_deref(), Some("rt-1"));
    }

    #[tokio::test]
    async fn finish_sign_in_without_a_refresh_token_still_signs_in() {
        let identity = FakeIdentity {
            exchange: Ok(Tokens {
                access_token: "at-1".into(),
                refresh_token: None,
            }),
            ..Default::default()
        };
        let s = service(identity, FakeStore::default());
        assert!(matches!(
            s.finish_sign_in(SERVER, CLIENT, &plan(), "c0de").await,
            AccountStatus::SignedIn { .. }
        ));
        assert_eq!(s.store.token(SERVER), None);
    }

    #[tokio::test]
    async fn finish_sign_in_refused_by_the_provider_signs_out_with_its_reason() {
        let identity = FakeIdentity {
            exchange: Err(CallError::Refused("Code expired".into())),
            ..Default::default()
        };
        let s = service(identity, FakeStore::default());
        assert_eq!(
            s.finish_sign_in(SERVER, CLIENT, &plan(), "c0de").await,
            AccountStatus::SignedOut {
                message: Some("Code expired".into())
            }
        );
    }

    #[tokio::test]
    async fn finish_sign_in_for_an_unknown_user_signs_out_and_forgets_the_token() {
        let identity = FakeIdentity {
            register: Err(CallError::Refused("Sign in to the web app first".into())),
            ..Default::default()
        };
        let s = service(identity, FakeStore::default());
        assert_eq!(
            s.finish_sign_in(SERVER, CLIENT, &plan(), "c0de").await,
            AccountStatus::SignedOut {
                message: Some("Sign in to the web app first".into())
            }
        );
        assert_eq!(s.store.token(SERVER), None);
    }

    // ── sign out ─────────────────────────────────────────────────────────────

    #[tokio::test]
    async fn sign_out_unregisters_revokes_the_newest_token_and_forgets_it() {
        let s = service(FakeIdentity::default(), FakeStore::with(SERVER, "rt-0"));
        assert_eq!(
            s.sign_out(SERVER, CLIENT).await,
            AccountStatus::SignedOut { message: None }
        );
        let calls = s.identity.calls();
        assert_eq!(calls[2], "refresh https://auth.example/o/token/ desk rt-0");
        assert_eq!(calls[3], format!("unregister {SERVER} {CLIENT} at-2"));
        assert_eq!(calls[4], "revoke https://auth.example/o/revoke/ desk rt-2");
        assert_eq!(s.store.token(SERVER), None);
    }

    #[tokio::test]
    async fn sign_out_with_the_server_down_still_forgets_the_sign_in() {
        let identity = FakeIdentity {
            desktop: Err(CallError::Unreachable("down".into())),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert_eq!(
            s.sign_out(SERVER, CLIENT).await,
            AccountStatus::SignedOut { message: None }
        );
        assert_eq!(s.store.token(SERVER), None);
    }

    #[tokio::test]
    async fn sign_out_without_a_kept_sign_in_calls_no_one() {
        let s = service(FakeIdentity::default(), FakeStore::default());
        assert_eq!(
            s.sign_out(SERVER, CLIENT).await,
            AccountStatus::SignedOut { message: None }
        );
        assert!(s.identity.calls().is_empty());
    }

    // ── Redis credentials ────────────────────────────────────────────────────

    #[tokio::test]
    async fn a_registration_hands_over_its_redis_credentials_once() {
        let s = service(FakeIdentity::default(), FakeStore::with(SERVER, "rt-0"));
        s.restore(SERVER, CLIENT).await;
        assert_eq!(s.take_issued(), Some(issued()));
        assert_eq!(s.take_issued(), None);
    }

    #[tokio::test]
    async fn a_server_with_no_redis_address_signs_in_with_no_target() {
        let identity = FakeIdentity {
            register: Ok(Registration {
                display_name: "Jane Doe".into(),
                redis: None,
            }),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        assert_eq!(
            s.restore(SERVER, CLIENT).await,
            AccountStatus::SignedIn {
                display_name: "Jane Doe".into(),
                redis_target: None,
            }
        );
        assert_eq!(s.take_issued(), None);
    }

    #[tokio::test]
    async fn a_refused_registration_issues_nothing() {
        let identity = FakeIdentity {
            register: Err(CallError::Refused("Sign in to the web app first".into())),
            ..Default::default()
        };
        let s = service(identity, FakeStore::with(SERVER, "rt-0"));
        s.restore(SERVER, CLIENT).await;
        assert_eq!(s.take_issued(), None);
    }

    #[test]
    fn the_status_never_carries_the_password() {
        let status = AccountStatus::SignedIn {
            display_name: "Jane Doe".into(),
            redis_target: Some("homelab:6379 as client-6f1c".into()),
        };
        assert!(!format!("{status:?}").contains("pw"));
    }

    // ── the status on the wire ───────────────────────────────────────────────

    #[test]
    fn status_serializes_with_a_state_tag_for_the_webview() {
        assert_eq!(
            serde_json::to_value(AccountStatus::SignedIn {
                display_name: "Jane Doe".into(),
                redis_target: Some("homelab:6379 as client-6f1c".into()),
            })
            .unwrap(),
            serde_json::json!({ "state": "signedIn", "displayName": "Jane Doe", "redisTarget": "homelab:6379 as client-6f1c" })
        );
        assert_eq!(
            serde_json::to_value(AccountStatus::SignedOut { message: None }).unwrap(),
            serde_json::json!({ "state": "signedOut", "message": null })
        );
        assert_eq!(
            serde_json::to_value(AccountStatus::NoServer).unwrap(),
            serde_json::json!({ "state": "noServer" })
        );
    }
}
