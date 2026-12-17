//! The loopback redirect (RFC 8252 §7.3): one request on `127.0.0.1:<port>/callback` carries the authorization code.

use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;

#[derive(Debug, Clone, PartialEq)]
pub enum CallbackError {
    /// The `state` did not match this sign-in: another tab's, or a forged request.
    WrongState,
    /// The provider refused, e.g. the user pressed Deny (`error=access_denied`).
    Denied(String),
    NoCode,
    TimedOut,
    Cancelled,
    Io(String),
}

impl CallbackError {
    /// The user-facing reason, shown on the Setup page.
    pub fn message(&self) -> String {
        match self {
            Self::WrongState => "Sign-in failed: the browser answered for another sign-in".into(),
            Self::Denied(e) => format!("Sign-in was refused ({e})"),
            Self::NoCode => "Sign-in failed: the browser brought back no code".into(),
            Self::TimedOut => "Sign-in timed out; try again".into(),
            Self::Cancelled => "Sign-in cancelled".into(),
            Self::Io(e) => format!("Sign-in failed: {e}"),
        }
    }
}

/// What one request to the listener is.
#[derive(Debug, PartialEq)]
pub enum Request {
    /// The redirect, with its outcome.
    Callback(Result<String, CallbackError>),
    /// Anything else, e.g. the browser asking for `/favicon.ico`.
    Other,
}

/// Reads `GET /callback?code=…&state=… HTTP/1.1`.
pub fn parse_request_line(line: &str, expected_state: &str) -> Request {
    let mut parts = line.split_whitespace();
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else {
        return Request::Other;
    };
    let Ok(url) = url::Url::parse(&format!("http://127.0.0.1{target}")) else {
        return Request::Other;
    };
    if url.path() != "/callback" {
        return Request::Other;
    }
    let param = |name: &str| {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    };
    if param("state").as_deref() != Some(expected_state) {
        return Request::Callback(Err(CallbackError::WrongState));
    }
    if let Some(error) = param("error") {
        return Request::Callback(Err(CallbackError::Denied(error)));
    }
    Request::Callback(
        param("code")
            .filter(|c| !c.is_empty())
            .ok_or(CallbackError::NoCode),
    )
}

/// Binds the loopback listener on a free port.
pub async fn bind() -> Result<(TcpListener, u16), CallbackError> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| CallbackError::Io(e.to_string()))?;
    let port = listener
        .local_addr()
        .map_err(|e| CallbackError::Io(e.to_string()))?
        .port();
    Ok((listener, port))
}

/// Waits for the redirect and answers the browser. Gives up after `timeout`, or when `cancel` turns true.
pub async fn wait_for_code(
    listener: TcpListener,
    expected_state: &str,
    mut cancel: watch::Receiver<bool>,
    timeout: Duration,
) -> Result<String, CallbackError> {
    let deadline = tokio::time::sleep(timeout);
    tokio::pin!(deadline);
    loop {
        tokio::select! {
            _ = &mut deadline => return Err(CallbackError::TimedOut),
            changed = cancel.changed() => {
                if changed.is_err() || *cancel.borrow() {
                    return Err(CallbackError::Cancelled);
                }
            }
            accepted = listener.accept() => {
                let (stream, _) = accepted.map_err(|e| CallbackError::Io(e.to_string()))?;
                if let Some(outcome) = answer(stream, expected_state).await {
                    return outcome;
                }
            }
        }
    }
}

/// Reads one request and answers it; `Some` when it was the redirect.
async fn answer(
    mut stream: TcpStream,
    expected_state: &str,
) -> Option<Result<String, CallbackError>> {
    let mut buf = vec![0u8; 8192];
    let mut len = 0;
    // The request line is all that matters; stop at the end of the headers or a full buffer.
    while len < buf.len() {
        match tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf[len..])).await {
            Ok(Ok(0)) | Err(_) => break,
            Ok(Ok(n)) => {
                len += n;
                if buf[..len].windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            Ok(Err(_)) => return None,
        }
    }
    let text = String::from_utf8_lossy(&buf[..len]);
    let line = text.lines().next().unwrap_or_default();
    match parse_request_line(line, expected_state) {
        Request::Other => {
            let _ = stream
                .write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await;
            None
        }
        Request::Callback(outcome) => {
            let message = match &outcome {
                Ok(_) => "Signed in. You can close this tab and return to iEngineer.".to_string(),
                Err(e) => e.message(),
            };
            let body = format!(
                "<!doctype html><meta charset=\"utf-8\"><title>iEngineer</title>\
                 <body style=\"font-family:system-ui;margin:3rem\"><p>{message}</p></body>"
            );
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes()).await;
            Some(outcome)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_code_when_the_state_matches() {
        assert_eq!(
            parse_request_line("GET /callback?code=abc123&state=s1 HTTP/1.1", "s1"),
            Request::Callback(Ok("abc123".into()))
        );
    }

    #[test]
    fn refuses_a_callback_for_another_state() {
        assert_eq!(
            parse_request_line("GET /callback?code=abc123&state=other HTTP/1.1", "s1"),
            Request::Callback(Err(CallbackError::WrongState))
        );
    }

    #[test]
    fn refuses_a_callback_without_a_state() {
        assert_eq!(
            parse_request_line("GET /callback?code=abc123 HTTP/1.1", "s1"),
            Request::Callback(Err(CallbackError::WrongState))
        );
    }

    #[test]
    fn reports_a_refusal_from_the_provider() {
        assert_eq!(
            parse_request_line("GET /callback?error=access_denied&state=s1 HTTP/1.1", "s1"),
            Request::Callback(Err(CallbackError::Denied("access_denied".into())))
        );
    }

    #[test]
    fn reports_a_callback_without_a_code() {
        assert_eq!(
            parse_request_line("GET /callback?state=s1 HTTP/1.1", "s1"),
            Request::Callback(Err(CallbackError::NoCode))
        );
    }

    #[test]
    fn decodes_an_escaped_code() {
        assert_eq!(
            parse_request_line("GET /callback?code=a%2Fb&state=s1 HTTP/1.1", "s1"),
            Request::Callback(Ok("a/b".into()))
        );
    }

    #[test]
    fn ignores_other_paths_and_methods() {
        assert_eq!(
            parse_request_line("GET /favicon.ico HTTP/1.1", "s1"),
            Request::Other
        );
        assert_eq!(
            parse_request_line("POST /callback?code=a&state=s1 HTTP/1.1", "s1"),
            Request::Other
        );
        assert_eq!(parse_request_line("", "s1"), Request::Other);
    }

    #[tokio::test]
    async fn waits_past_a_favicon_request_for_the_redirect() {
        let (listener, port) = bind().await.unwrap();
        let (_tx, rx) = watch::channel(false);
        let waiting =
            tokio::spawn(
                async move { wait_for_code(listener, "s1", rx, Duration::from_secs(5)).await },
            );

        let mut favicon = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        favicon
            .write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: x\r\n\r\n")
            .await
            .unwrap();
        let mut reply = String::new();
        favicon.read_to_string(&mut reply).await.unwrap();
        assert!(reply.starts_with("HTTP/1.1 404"));

        let mut browser = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        browser
            .write_all(b"GET /callback?code=c0de&state=s1 HTTP/1.1\r\nHost: x\r\n\r\n")
            .await
            .unwrap();
        let mut page = String::new();
        browser.read_to_string(&mut page).await.unwrap();
        assert!(page.contains("Signed in."));

        assert_eq!(waiting.await.unwrap(), Ok("c0de".into()));
    }

    #[tokio::test]
    async fn stops_waiting_when_cancelled() {
        let (listener, _port) = bind().await.unwrap();
        let (tx, rx) = watch::channel(false);
        let waiting =
            tokio::spawn(
                async move { wait_for_code(listener, "s1", rx, Duration::from_secs(5)).await },
            );
        tx.send(true).unwrap();
        assert_eq!(waiting.await.unwrap(), Err(CallbackError::Cancelled));
    }

    #[tokio::test(start_paused = true)]
    async fn gives_up_after_the_timeout() {
        let (listener, _port) = bind().await.unwrap();
        let (_tx, rx) = watch::channel(false);
        assert_eq!(
            wait_for_code(listener, "s1", rx, Duration::from_secs(300)).await,
            Err(CallbackError::TimedOut)
        );
    }
}
