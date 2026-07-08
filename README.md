# EchoVibe

EchoVibe is a browser-based real-time audio perception prototype with Gemini audio analysis, local fallback simulation, Firebase storage integration, and a Node static/proxy server.

## Local Setup

1. Copy `config.example.js` to `config.js`.
2. Fill in the Firebase web config in `config.js`.
3. Set the server-side Gemini key in your shell or `.env`:

```sh
GEMINI_API_KEY=your_key_here
```

4. Start the app:

```sh
npm start
```

The default local URL is `http://127.0.0.1:5173`.
