//! Where the refresh token lives between launches: the OS keychain (Windows Credential Manager, macOS Keychain).

const SERVICE: &str = "iEngineer";

pub trait TokenStore: Send + Sync {
    /// The refresh token kept for this server, if any.
    fn get(&self, server: &str) -> Result<Option<String>, String>;
    fn set(&self, server: &str, token: &str) -> Result<(), String>;
    /// Removes it; nothing to remove is fine.
    fn delete(&self, server: &str) -> Result<(), String>;
}

/// One keychain entry per server origin, so switching servers keeps each sign-in.
pub struct KeyringStore;

impl KeyringStore {
    fn entry(server: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, server)
            .map_err(|e| format!("The keychain is unavailable: {e}"))
    }
}

impl TokenStore for KeyringStore {
    fn get(&self, server: &str) -> Result<Option<String>, String> {
        match Self::entry(server)?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("The keychain could not be read: {e}")),
        }
    }

    fn set(&self, server: &str, token: &str) -> Result<(), String> {
        Self::entry(server)?
            .set_password(token)
            .map_err(|e| format!("The keychain could not be written: {e}"))
    }

    fn delete(&self, server: &str) -> Result<(), String> {
        match Self::entry(server)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("The keychain could not be cleared: {e}")),
        }
    }
}
