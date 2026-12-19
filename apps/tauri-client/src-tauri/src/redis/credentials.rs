//! The Redis credentials the server issues at each registration (Docs/Specs/client-redis-credentials.md §2), turned
//! into a connection URL and a target that is safe to log or show.

use serde::Deserialize;

/// `redis` in the `PUT /api/v1/clients/:id` reply. Held in memory only.
#[derive(Clone, PartialEq, Eq, Deserialize)]
pub struct RedisCredentials {
    pub url: String,
    pub username: String,
    pub password: String,
}

/// Never prints the password: credentials pass through code that logs.
impl std::fmt::Debug for RedisCredentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RedisCredentials")
            .field("url", &self.url)
            .field("username", &self.username)
            .field("password", &"<redacted>")
            .finish()
    }
}

/// `redis://<user>:<password>@host:port`, with the user and password percent-encoded.
pub fn connection_url(creds: &RedisCredentials) -> Result<String, String> {
    let mut url = url::Url::parse(&creds.url).map_err(|e| format!("Bad Redis address: {e}"))?;
    if url.scheme() != "redis" && url.scheme() != "rediss" {
        return Err(format!("Bad Redis address: {} is not redis:// or rediss://", url.scheme()));
    }
    // Encoded here: `set_password` leaves `%` alone, taking it for an escape already made.
    url.set_username(&encode(&creds.username))
        .map_err(|_| "Bad Redis address: it cannot carry a user".to_string())?;
    url.set_password(Some(&encode(&creds.password)))
        .map_err(|_| "Bad Redis address: it cannot carry a password".to_string())?;
    Ok(url.into())
}

fn encode(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string()
}

/// `host:port as <user>`, for the Setup page, the status and logs.
pub fn target_of(creds: &RedisCredentials) -> String {
    match url::Url::parse(&creds.url) {
        Ok(url) => format!(
            "{}:{} as {}",
            url.host_str().unwrap_or("?"),
            url.port().unwrap_or(6379),
            creds.username
        ),
        Err(_) => format!("? as {}", creds.username),
    }
}

/// `host:port as <user>` of a connection URL (the user percent-decoded), never its password; empty for an empty URL.
pub fn target_of_url(connection_url: &str) -> String {
    if connection_url.is_empty() {
        return String::new();
    }
    match url::Url::parse(connection_url) {
        Ok(url) => {
            let user = percent_decode(url.username());
            if user.is_empty() {
                host_of(connection_url)
            } else {
                format!("{} as {}", host_of(connection_url), user)
            }
        }
        Err(_) => "?".into(),
    }
}

fn percent_decode(s: &str) -> String {
    url::form_urlencoded::parse(format!("x={s}").as_bytes())
        .next()
        .map(|(_, v)| v.into_owned())
        .unwrap_or_default()
}

/// Host and port of a connection URL, for logs: never its user or password.
pub fn host_of(connection_url: &str) -> String {
    match url::Url::parse(connection_url) {
        Ok(url) => format!(
            "{}:{}",
            url.host_str().unwrap_or("?"),
            url.port().unwrap_or(6379)
        ),
        Err(_) => "?".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn creds(url: &str, password: &str) -> RedisCredentials {
        RedisCredentials {
            url: url.into(),
            username: "client-6f1c2d4e".into(),
            password: password.into(),
        }
    }

    #[test]
    fn builds_a_connection_url_with_the_user_and_password() {
        assert_eq!(
            connection_url(&creds("redis://homelab:6379", "pw")).unwrap(),
            "redis://client%2D6f1c2d4e:pw@homelab:6379"
        );
    }

    #[test]
    fn encodes_special_characters_so_redis_decodes_them_back() {
        let url = connection_url(&creds("rediss://homelab", "a@b:c/d%")).unwrap();
        assert!(url.ends_with(":a%40b%3Ac%2Fd%25@homelab"), "{url}");
        let info: redis::ConnectionInfo = url.as_str().parse().unwrap();
        assert_eq!(info.redis.password.as_deref(), Some("a@b:c/d%"));
        assert_eq!(info.redis.username.as_deref(), Some("client-6f1c2d4e"));
    }

    #[test]
    fn refuses_an_address_that_is_not_redis() {
        assert!(connection_url(&creds("http://homelab:6379", "pw")).is_err());
        assert!(connection_url(&creds("not a url", "pw")).is_err());
    }

    #[test]
    fn names_the_target_without_the_password() {
        assert_eq!(target_of(&creds("redis://homelab:6380", "pw")), "homelab:6380 as client-6f1c2d4e");
        assert_eq!(target_of(&creds("redis://homelab", "pw")), "homelab:6379 as client-6f1c2d4e");
    }

    #[test]
    fn names_the_target_of_a_connection_url_without_the_password() {
        assert_eq!(
            target_of_url("redis://client-x:s3cret@homelab:6379"),
            "homelab:6379 as client-x"
        );
        assert_eq!(target_of_url(""), "");
    }

    #[test]
    fn logs_only_the_host_of_a_connection_url() {
        assert_eq!(host_of("redis://client-x:secret@homelab:6379"), "homelab:6379");
    }

    #[test]
    fn debug_hides_the_password() {
        let shown = format!("{:?}", creds("redis://homelab:6379", "s3cret"));
        assert!(!shown.contains("s3cret"));
        assert!(shown.contains("<redacted>"));
    }
}
