//! The HTTP calls sign-in makes: the server's desktop config and client registration, and the provider's discovery,
//! token and revocation endpoints (Docs/Specs/contracts/desktop-identity.md). Responses are read by pure functions so
//! they can be tested without a network.

use serde::Deserialize;

pub use crate::redis::credentials::RedisCredentials;
use std::future::Future;
use std::time::Duration;

/// `GET /api/v1/auth/desktop`: the provider the desktop client signs in with.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfig {
    pub issuer: String,
    /// The provider's client id, not this client's `client_id`.
    pub client_id: String,
}

/// The parts of the provider's OpenID configuration sign-in uses.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct IssuerMetadata {
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    #[serde(default)]
    pub revocation_endpoint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Tokens {
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum CallError {
    /// No answer, or one that says nothing about this client (5xx, a proxy page): try again later.
    Unreachable(String),
    /// A definite no, with the server's words.
    Refused(String),
    /// The refresh token is revoked or expired: signed out.
    InvalidGrant,
    /// The server is on another major version than this app (Docs/Specs/release-deployment.md §2). Not a sign-in
    /// problem, so the sign-in is kept.
    VersionMismatch { server_version: String },
}

/// This app's version, sent on every registration and compared by the server's major.
pub const CLIENT_VERSION: &str = env!("CARGO_PKG_VERSION");
/// The header the server reads it from.
pub const CLIENT_VERSION_HEADER: &str = "X-Client-Version";
/// Sent as `sign-in` only when a person signs in. The server refuses an automatic registration of a client its user
/// removed on the web (Docs/Specs/contracts/desktop-identity.md).
pub const REGISTRATION_HEADER: &str = "X-Registration";

pub trait Identity: Send + Sync {
    /// `None` when the server has desktop sign-in turned off.
    fn desktop_config(
        &self,
        server: &str,
    ) -> impl Future<Output = Result<Option<DesktopConfig>, CallError>> + Send;
    fn issuer_metadata(
        &self,
        issuer: &str,
    ) -> impl Future<Output = Result<IssuerMetadata, CallError>> + Send;
    fn exchange_code(
        &self,
        token_endpoint: &str,
        client_id: &str,
        code: &str,
        verifier: &str,
        redirect_uri: &str,
    ) -> impl Future<Output = Result<Tokens, CallError>> + Send;
    fn refresh(
        &self,
        token_endpoint: &str,
        client_id: &str,
        refresh_token: &str,
    ) -> impl Future<Output = Result<Tokens, CallError>> + Send;
    fn revoke(
        &self,
        endpoint: &str,
        client_id: &str,
        refresh_token: &str,
    ) -> impl Future<Output = Result<(), CallError>> + Send;
    /// Registers this client to the token's user; resolves to their display name. `interactive` when a person has just
    /// signed in, not at launch or on a retry.
    fn register(
        &self,
        server: &str,
        client_id: &str,
        access_token: &str,
        interactive: bool,
    ) -> impl Future<Output = Result<Registration, CallError>> + Send;
    fn unregister(
        &self,
        server: &str,
        client_id: &str,
        access_token: &str,
    ) -> impl Future<Output = Result<(), CallError>> + Send;
}

/// The server's `{ message }`, else a generic line with the status.
fn server_message(status: u16, body: &str) -> String {
    #[derive(Deserialize)]
    struct Body {
        message: String,
    }
    serde_json::from_str::<Body>(body)
        .map(|b| b.message)
        .unwrap_or_else(|_| format!("The server answered {status}"))
}

fn unreachable(status: u16, body: &str) -> CallError {
    CallError::Unreachable(server_message(status, body))
}

pub fn parse_desktop_config(status: u16, body: &str) -> Result<Option<DesktopConfig>, CallError> {
    match status {
        200 => serde_json::from_str(body).map(Some).map_err(|_| {
            CallError::Unreachable(
                "The server's desktop sign-in answer is unreadable; is this an iEngineer server?"
                    .into(),
            )
        }),
        404 => Ok(None),
        _ => Err(unreachable(status, body)),
    }
}

pub fn parse_issuer_metadata(status: u16, body: &str) -> Result<IssuerMetadata, CallError> {
    if status != 200 {
        return Err(CallError::Unreachable(format!(
            "The sign-in provider answered {status}"
        )));
    }
    serde_json::from_str(body).map_err(|_| {
        CallError::Unreachable("The sign-in provider's configuration is unreadable".into())
    })
}

/// A token endpoint answer (RFC 6749 §5): tokens on 200, `invalid_grant` as signed out, anything else as unreachable.
pub fn parse_token_response(status: u16, body: &str) -> Result<Tokens, CallError> {
    #[derive(Deserialize)]
    struct OAuthError {
        error: String,
        #[serde(default)]
        error_description: Option<String>,
    }
    if status == 200 {
        return serde_json::from_str(body).map_err(|_| {
            CallError::Unreachable("The sign-in provider's token answer is unreadable".into())
        });
    }
    match serde_json::from_str::<OAuthError>(body) {
        Ok(e) if e.error == "invalid_grant" => Err(CallError::InvalidGrant),
        Ok(e) if status < 500 => Err(CallError::Refused(e.error_description.unwrap_or(e.error))),
        _ => Err(CallError::Unreachable(format!(
            "The sign-in provider answered {status}"
        ))),
    }
}

/// A registration: who the client belongs to, and the Redis credentials the server issued (none when the server has
/// no Redis address for clients).
#[derive(Debug, Clone, PartialEq)]
pub struct Registration {
    pub display_name: String,
    pub redis: Option<RedisCredentials>,
}

/// `PUT /api/v1/clients/:id`: the display name and Redis credentials on 200; 400/401/403/404 are a definite no.
pub fn parse_register(status: u16, body: &str) -> Result<Registration, CallError> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct User {
        display_name: String,
    }
    #[derive(Deserialize)]
    struct Registered {
        user: User,
        // Absent from an older server, null from one with no Redis address for clients.
        #[serde(default)]
        redis: Option<RedisCredentials>,
    }
    match status {
        200 => serde_json::from_str::<Registered>(body)
            .map(|r| Registration {
                display_name: r.user.display_name,
                redis: r.redis,
            })
            .map_err(|_| {
                CallError::Unreachable("The server's registration answer is unreadable".into())
            }),
        409 => match version_mismatch(body) {
            Some(server_version) => Err(CallError::VersionMismatch { server_version }),
            None => Err(CallError::Refused(server_message(status, body))),
        },
        400 | 401 | 403 | 404 => Err(CallError::Refused(server_message(status, body))),
        _ => Err(unreachable(status, body)),
    }
}

/// The server's version from a 409 `{ details: { code: "version_mismatch", serverVersion } }`.
fn version_mismatch(body: &str) -> Option<String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Details {
        code: String,
        server_version: String,
    }
    #[derive(Deserialize)]
    struct Body {
        details: Details,
    }
    let parsed: Body = serde_json::from_str(body).ok()?;
    (parsed.details.code == "version_mismatch").then_some(parsed.details.server_version)
}

/// The real calls, over `reqwest` with native TLS.
pub struct HttpIdentity {
    client: reqwest::Client,
}

impl HttpIdentity {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .expect("the HTTP client builds");
        Self { client }
    }

    async fn read(
        response: Result<reqwest::Response, reqwest::Error>,
    ) -> Result<(u16, String), CallError> {
        let response =
            response.map_err(|e| CallError::Unreachable(format!("Can't reach {}", host_of(&e))))?;
        let status = response.status().as_u16();
        let body = response
            .text()
            .await
            .map_err(|e| CallError::Unreachable(e.to_string()))?;
        Ok((status, body))
    }
}

fn host_of(e: &reqwest::Error) -> String {
    e.url()
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_else(|| "the server".into())
}

fn client_url(server: &str, client_id: &str) -> String {
    format!(
        "{}/api/v1/clients/{client_id}",
        server.trim_end_matches('/')
    )
}

impl Identity for HttpIdentity {
    async fn desktop_config(&self, server: &str) -> Result<Option<DesktopConfig>, CallError> {
        let url = format!("{}/api/v1/auth/desktop", server.trim_end_matches('/'));
        let (status, body) = Self::read(self.client.get(url).send().await).await?;
        parse_desktop_config(status, &body)
    }

    async fn issuer_metadata(&self, issuer: &str) -> Result<IssuerMetadata, CallError> {
        let url = format!(
            "{}/.well-known/openid-configuration",
            issuer.trim_end_matches('/')
        );
        let (status, body) = Self::read(self.client.get(url).send().await).await?;
        parse_issuer_metadata(status, &body)
    }

    async fn exchange_code(
        &self,
        token_endpoint: &str,
        client_id: &str,
        code: &str,
        verifier: &str,
        redirect_uri: &str,
    ) -> Result<Tokens, CallError> {
        let form = [
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", redirect_uri),
            ("client_id", client_id),
            ("code_verifier", verifier),
        ];
        let (status, body) =
            Self::read(self.client.post(token_endpoint).form(&form).send().await).await?;
        parse_token_response(status, &body)
    }

    async fn refresh(
        &self,
        token_endpoint: &str,
        client_id: &str,
        refresh_token: &str,
    ) -> Result<Tokens, CallError> {
        let form = [
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
            ("client_id", client_id),
        ];
        let (status, body) =
            Self::read(self.client.post(token_endpoint).form(&form).send().await).await?;
        parse_token_response(status, &body)
    }

    async fn revoke(
        &self,
        endpoint: &str,
        client_id: &str,
        refresh_token: &str,
    ) -> Result<(), CallError> {
        let form = [
            ("token", refresh_token),
            ("token_type_hint", "refresh_token"),
            ("client_id", client_id),
        ];
        let (status, body) =
            Self::read(self.client.post(endpoint).form(&form).send().await).await?;
        if status == 200 {
            Ok(())
        } else {
            Err(unreachable(status, &body))
        }
    }

    async fn register(
        &self,
        server: &str,
        client_id: &str,
        access_token: &str,
        interactive: bool,
    ) -> Result<Registration, CallError> {
        let mut request = self
            .client
            .put(client_url(server, client_id))
            .header(CLIENT_VERSION_HEADER, CLIENT_VERSION)
            .bearer_auth(access_token);
        if interactive {
            request = request.header(REGISTRATION_HEADER, "sign-in");
        }
        let (status, body) = Self::read(request.send().await).await?;
        parse_register(status, &body)
    }

    async fn unregister(
        &self,
        server: &str,
        client_id: &str,
        access_token: &str,
    ) -> Result<(), CallError> {
        let request = self
            .client
            .delete(client_url(server, client_id))
            .bearer_auth(access_token);
        let (status, body) = Self::read(request.send().await).await?;
        if status == 204 {
            Ok(())
        } else {
            Err(unreachable(status, &body))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_409_version_mismatch_carries_the_servers_version() {
        let body = r#"{"message":"different majors","details":{"code":"version_mismatch","serverVersion":"2.1.0","clientVersion":"1.4.0"}}"#;
        assert_eq!(
            parse_register(409, body),
            Err(CallError::VersionMismatch {
                server_version: "2.1.0".into()
            })
        );
    }

    #[test]
    fn a_client_removed_on_the_web_is_refused_with_the_servers_words() {
        let body = r#"{"message":"This PC was removed","details":{"code":"client_removed"}}"#;
        assert_eq!(
            parse_register(409, body),
            Err(CallError::Refused("This PC was removed".into()))
        );
    }

    #[test]
    fn a_409_that_is_not_a_version_mismatch_is_a_refusal() {
        assert_eq!(
            parse_register(409, r#"{"message":"Conflict"}"#),
            Err(CallError::Refused("Conflict".into()))
        );
        assert_eq!(
            parse_register(409, r#"{"message":"x","details":{"code":"other","serverVersion":"2.0.0"}}"#),
            Err(CallError::Refused("x".into()))
        );
    }

    #[test]
    fn the_client_version_is_a_release_version() {
        let parts: Vec<&str> = CLIENT_VERSION.split('.').collect();
        assert_eq!(parts.len(), 3, "MAJOR.MINOR.PATCH, got {CLIENT_VERSION}");
        assert!(parts.iter().all(|p| p.parse::<u32>().is_ok()));
    }

    #[test]
    fn reads_the_desktop_config() {
        let body = r#"{"issuer":"https://auth.example/application/o/desk/","clientId":"iengineer-desktop"}"#;
        assert_eq!(
            parse_desktop_config(200, body),
            Ok(Some(DesktopConfig {
                issuer: "https://auth.example/application/o/desk/".into(),
                client_id: "iengineer-desktop".into()
            }))
        );
    }

    #[test]
    fn treats_a_404_as_desktop_sign_in_turned_off() {
        assert_eq!(
            parse_desktop_config(404, r#"{"message":"Desktop sign-in is not configured"}"#),
            Ok(None)
        );
    }

    #[test]
    fn treats_an_unreadable_desktop_config_as_unreachable() {
        assert!(matches!(
            parse_desktop_config(200, "<html>"),
            Err(CallError::Unreachable(_))
        ));
    }

    #[test]
    fn treats_a_server_error_as_unreachable() {
        assert_eq!(
            parse_desktop_config(502, "Bad gateway"),
            Err(CallError::Unreachable("The server answered 502".into()))
        );
    }

    #[test]
    fn reads_the_issuer_metadata_with_and_without_revocation() {
        let full = r#"{"issuer":"x","authorization_endpoint":"https://a/authorize/","token_endpoint":"https://a/token/","revocation_endpoint":"https://a/revoke/","jwks_uri":"https://a/jwks/"}"#;
        let meta = parse_issuer_metadata(200, full).unwrap();
        assert_eq!(meta.token_endpoint, "https://a/token/");
        assert_eq!(
            meta.revocation_endpoint.as_deref(),
            Some("https://a/revoke/")
        );
        let bare = r#"{"authorization_endpoint":"https://a/authorize/","token_endpoint":"https://a/token/"}"#;
        assert_eq!(
            parse_issuer_metadata(200, bare)
                .unwrap()
                .revocation_endpoint,
            None
        );
    }

    #[test]
    fn reads_tokens_with_a_refresh_token() {
        let body = r#"{"access_token":"at","token_type":"Bearer","expires_in":300,"refresh_token":"rt","id_token":"it"}"#;
        assert_eq!(
            parse_token_response(200, body),
            Ok(Tokens {
                access_token: "at".into(),
                refresh_token: Some("rt".into())
            })
        );
    }

    #[test]
    fn reads_tokens_without_a_refresh_token() {
        assert_eq!(
            parse_token_response(200, r#"{"access_token":"at"}"#)
                .unwrap()
                .refresh_token,
            None
        );
    }

    #[test]
    fn treats_invalid_grant_as_signed_out() {
        let body =
            r#"{"error":"invalid_grant","error_description":"The refresh token is invalid"}"#;
        assert_eq!(
            parse_token_response(400, body),
            Err(CallError::InvalidGrant)
        );
    }

    #[test]
    fn reports_another_oauth_error_in_its_own_words() {
        let body =
            r#"{"error":"invalid_client","error_description":"Client authentication failed"}"#;
        assert_eq!(
            parse_token_response(401, body),
            Err(CallError::Refused("Client authentication failed".into()))
        );
    }

    #[test]
    fn treats_a_provider_outage_as_unreachable() {
        assert!(matches!(
            parse_token_response(503, "down"),
            Err(CallError::Unreachable(_))
        ));
    }

    #[test]
    fn reads_the_display_name_and_redis_credentials_from_a_registration() {
        let body = r#"{"clientId":"6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f","user":{"displayName":"Jane Doe"},
            "redis":{"url":"redis://homelab:6379","username":"client-6f1c2d4e","password":"pw"}}"#;
        assert_eq!(
            parse_register(200, body),
            Ok(Registration {
                display_name: "Jane Doe".into(),
                redis: Some(RedisCredentials {
                    url: "redis://homelab:6379".into(),
                    username: "client-6f1c2d4e".into(),
                    password: "pw".into(),
                }),
            })
        );
    }

    #[test]
    fn reads_a_registration_without_redis_credentials() {
        let null = r#"{"clientId":"x","user":{"displayName":"Jane Doe"},"redis":null}"#;
        let missing = r#"{"clientId":"x","user":{"displayName":"Jane Doe"}}"#;
        assert_eq!(parse_register(200, null).unwrap().redis, None);
        assert_eq!(parse_register(200, missing).unwrap().redis, None);
    }

    #[test]
    fn reports_a_refused_registration_in_the_servers_words() {
        assert_eq!(
            parse_register(403, r#"{"message":"Sign in to the web app first"}"#),
            Err(CallError::Refused("Sign in to the web app first".into()))
        );
    }

    #[test]
    fn treats_a_registration_outage_as_unreachable() {
        assert_eq!(
            parse_register(
                503,
                r#"{"message":"The client could not be registered: the database is unavailable"}"#
            ),
            Err(CallError::Unreachable(
                "The client could not be registered: the database is unavailable".into()
            ))
        );
    }

    #[test]
    fn builds_the_client_url_without_a_double_slash() {
        assert_eq!(
            client_url("https://x.example/", "abc"),
            "https://x.example/api/v1/clients/abc"
        );
    }
}
