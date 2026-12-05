# Proofs of concept

Historical experiments, kept as the record behind past decisions. They are **not** npm workspaces of the root project, so their dependencies (LangChain, whisper.cpp, …) stay out of the product install and build.

| POC | Topic | Status |
| --- | --- | --- |
| `0001-audio-pipeline-latency` | STT → LLM → TTS round-trip latency | Concluded; voice features were removed in the 2026-12 reset |
| `0002-local-stt-latency` | Local Whisper STT latency (Rust) | Concluded; superseded by the reset |
| `0003-streaming-llm-tts` | Streaming LLM output into TTS | Concluded; superseded by the reset |
| `_template` | Template for new POCs | — |

## Running a POC standalone

Each POC installs on its own:

```bash
cd pocs/0001-audio-pipeline-latency
npm install
npm run <script>   # see that POC's package.json / README
```

Rust POCs (e.g. `0002-local-stt-latency`) build with `cargo` from their own directory.
