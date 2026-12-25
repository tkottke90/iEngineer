//! The OBS password, in the OS keychain: never in `config.json`, never in a log, never sent to the server.

const SERVICE: &str = "iEngineer";
/// Server sign-ins use the server's origin as the account name, so this cannot collide with one.
const ACCOUNT: &str = "obs-websocket";

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| format!("The keychain is unavailable: {e}"))
}

/// The saved password; empty when there is none.
pub fn get() -> Result<String, String> {
    match entry()?.get_password() {
        Ok(password) => Ok(password),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(e) => Err(format!("The keychain could not be read: {e}")),
    }
}

/// Saves the password; an empty one removes it.
pub fn set(password: &str) -> Result<(), String> {
    let entry = entry()?;
    let result = if password.is_empty() {
        match entry.delete_credential() {
            Err(keyring::Error::NoEntry) => Ok(()),
            other => other,
        }
    } else {
        entry.set_password(password)
    };
    result.map_err(|e| format!("The keychain could not be written: {e}"))
}
