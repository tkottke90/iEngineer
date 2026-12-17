//! PKCE (RFC 7636, S256) and the authorization request, built by hand: the `oauth2` crate pins its own `reqwest`.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};

/// 32 random bytes as unpadded base64url: 43 characters, inside RFC 7636's 43–128 for a verifier.
pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the OS random source is available");
    URL_SAFE_NO_PAD.encode(bytes)
}

/// `BASE64URL(SHA256(verifier))`, the S256 code challenge.
pub fn challenge_for(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// The provider's authorize URL for this sign-in. `offline_access` asks for the refresh token the client keeps.
pub fn authorize_url(
    endpoint: &str,
    client_id: &str,
    redirect_uri: &str,
    verifier: &str,
    state: &str,
) -> Result<String, String> {
    let mut url = url::Url::parse(endpoint).map_err(|e| format!("Bad authorize endpoint: {e}"))?;
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("scope", "openid profile offline_access")
        .append_pair("code_challenge", &challenge_for(verifier))
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", state);
    Ok(url.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn challenge_matches_the_rfc_7636_example() {
        // RFC 7636 Appendix B.
        assert_eq!(
            challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn random_tokens_are_43_url_safe_characters_and_differ() {
        let a = random_token();
        let b = random_token();
        assert_eq!(a.len(), 43);
        assert!(a
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert_ne!(a, b);
    }

    #[test]
    fn authorize_url_carries_the_pkce_challenge_state_and_scopes() {
        let url = authorize_url(
            "https://auth.example/application/o/authorize/",
            "iengineer-desktop",
            "http://127.0.0.1:53111/callback",
            "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
            "st4te",
        )
        .unwrap();
        let parsed = url::Url::parse(&url).unwrap();
        let q: std::collections::HashMap<_, _> = parsed.query_pairs().into_owned().collect();
        assert_eq!(parsed.path(), "/application/o/authorize/");
        assert_eq!(q["response_type"], "code");
        assert_eq!(q["client_id"], "iengineer-desktop");
        assert_eq!(q["redirect_uri"], "http://127.0.0.1:53111/callback");
        assert_eq!(q["scope"], "openid profile offline_access");
        assert_eq!(
            q["code_challenge"],
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(q["state"], "st4te");
    }

    #[test]
    fn authorize_url_refuses_a_bad_endpoint() {
        assert!(authorize_url("not a url", "c", "r", "v", "s").is_err());
    }
}
