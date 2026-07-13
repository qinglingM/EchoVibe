# EchoVibe AI Provider

EchoVibe supports three audio analysis providers through `.env`.

## LOCAL

No external API cost. Uses browser-side acoustic features plus the local server rules.

```env
AI_PROVIDER=LOCAL
```

## QWEN

Uses Alibaba Cloud Model Studio / DashScope audio understanding. Keep the browser-side throttle enabled so calls happen only when the sound changes meaningfully or the minimum interval has passed.

```env
AI_PROVIDER=QWEN
DASHSCOPE_API_KEY=sk-...
QWEN_MODEL=qwen3.5-omni-plus-2026-03-15
QWEN_ENDPOINT=https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation
```

## GEMINI

Uses the previous Gemini audio understanding path.

```env
AI_PROVIDER=GEMINI
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-2.5-flash
```

After changing `.env`, restart the Node server.

Frontend throttling is controlled in `config.js`:

```js
SEMANTIC_MIN_INTERVAL_MS: 2500,
SEMANTIC_SIGNIFICANT_DELTA: 0.10
```
