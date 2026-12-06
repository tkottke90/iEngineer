use anyhow::Result;
use redis::aio::MultiplexedConnection;

pub const LIVE_STREAM: &str = "iracing:telemetry:live";
pub const SESSION_STREAM: &str = "iracing:telemetry:session";
const LIVE_MAXLEN: u64 = 3600; // 60 seconds at 60 Hz
const SESSION_MAXLEN: u64 = 900; // 60 seconds at 15 Hz
const EVENT_MAXLEN: u64 = 100;

pub struct RedisPublisher {
    conn: MultiplexedConnection,
    client_id: String,
}

impl RedisPublisher {
    pub async fn new(redis_url: &str, client_id: String) -> Result<Self> {
        let client = redis::Client::open(redis_url)?;
        let conn = client.get_multiplexed_async_connection().await?;
        Ok(Self { conn, client_id })
    }

    /// The id stamped on every entry this publisher writes.
    pub fn client_id(&self) -> &str {
        &self.client_id
    }

    pub async fn publish_live(&mut self, fields: Vec<(&str, &str)>) -> Result<()> {
        let _: String = redis::cmd("XADD")
            .arg(LIVE_STREAM)
            .arg("MAXLEN")
            .arg("~")
            .arg(LIVE_MAXLEN)
            .arg("*")
            .arg(fields.as_slice())
            .query_async(&mut self.conn)
            .await?;
        Ok(())
    }

    pub async fn publish_session(&mut self, fields: Vec<(&str, &str)>) -> Result<()> {
        let _: String = redis::cmd("XADD")
            .arg(SESSION_STREAM)
            .arg("MAXLEN")
            .arg("~")
            .arg(SESSION_MAXLEN)
            .arg("*")
            .arg(fields.as_slice())
            .query_async(&mut self.conn)
            .await?;
        Ok(())
    }

    pub async fn publish_event(&mut self, stream: &str, payload_json: &str) -> Result<()> {
        let _: String = redis::cmd("XADD")
            .arg(stream)
            .arg("MAXLEN")
            .arg("~")
            .arg(EVENT_MAXLEN)
            .arg("*")
            .arg(&[("payload", payload_json)])
            .query_async(&mut self.conn)
            .await?;
        Ok(())
    }
}
