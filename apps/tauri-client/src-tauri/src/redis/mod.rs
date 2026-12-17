pub mod credentials;
pub mod supervisor;

/// The Redis the tests that need one connect to: `REDIS_URL` (with a user and password under the ACL in
/// infra/redis/start.sh, e.g. the shared iracing-client user), else an open local Redis.
#[cfg(test)]
pub fn test_redis_url() -> String {
    std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:6379".into())
}
