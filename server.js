const http = require("http");
const fs = require("fs");
const path = require("path");

try {
  process.loadEnvFile(path.join(__dirname, ".env"));
} catch {
  // .env is optional; env vars may be set in the shell instead
}

const PORT = Number(process.env.PORT || 5173);
const ROOT = __dirname;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GEMINI_ENDPOINT = process.env.GEMINI_ENDPOINT || "https://generativelanguage.googleapis.com/v1beta/models";
const API_TIMEOUT_MS = Number(process.env.API_TIMEOUT_MS || 25000);
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 8 * 1024 * 1024);

const SYSTEM_PROMPT = `You are EchoVibe's synesthesia audio analysis engine.
Analyze a short real-world audio clip and return only one JSON object.

States:
- IDLE: quiet indoor ambience, white noise, fan, AC, keyboard, low activity.
- AMBIENT: music, speech, human activity, nature sounds, rain, applause, or any noticeable non-dangerous sound event.
- ALERT: sirens, screams, explosions, earthquake alerts, crashes, or clearly dangerous sounds.

Visual constraints:
- IDLE: cool gray or pale blue, blur_radius_px 60-80, animation_speed_multiplier 0.2-0.6.
- AMBIENT: saturated cyan, blue, amber, orange, or pink, blur_radius_px 40-65, animation_speed_multiplier 0.6-1.5.
- ALERT: dark red and bright orange-red, blur_radius_px 20-35, animation_speed_multiplier 3.0-5.0.

Output schema:
{
  "timestamp": 1715123456,
  "state_code": "IDLE",
  "haptic_profile": {
    "pattern_id": "P_NONE",
    "amplitude": 0,
    "interval_ms": 0
  },
  "visual_profile": {
    "primary_hex": "#4A5568",
    "secondary_hex": "#718096",
    "blur_radius_px": 70,
    "animation_speed_multiplier": 0.6
  },
  "journal_metadata": {
    "should_record": false,
    "vibe_prompt": "null"
  }
}`;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf"
};

function getApiKey() {
  return process.env.GEMINI_API_KEY || "";
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendError(res, status, message, code = "PROXY_ERROR") {
  sendJson(res, status, {
    error: {
      code,
      message,
      status: code
    }
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body is too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error("Invalid JSON request body"));
      }
    });

    req.on("error", reject);
  });
}

function extractJson(text) {
  let cleaned = String(text || "").trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
  }
  return JSON.parse(cleaned);
}

function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function validateGeminiResult(data) {
  const validStates = new Set(["IDLE", "AMBIENT", "ALERT"]);
  if (!validStates.has(data.state_code)) {
    throw new Error(`Invalid state_code: ${data.state_code}`);
  }

  if (!data.visual_profile || !data.haptic_profile || !data.journal_metadata) {
    throw new Error("Gemini response is missing required fields");
  }

  data.visual_profile.blur_radius_px = clamp(data.visual_profile.blur_radius_px, 20, 80, 50);
  data.visual_profile.animation_speed_multiplier = clamp(data.visual_profile.animation_speed_multiplier, 0.1, 5, 0.5);
  data.haptic_profile.amplitude = clamp(data.haptic_profile.amplitude, 0, 255, 0);

  if (!data.timestamp) {
    data.timestamp = Math.floor(Date.now() / 1000);
  }

  return data;
}

function summarizeGoogleError(errorText) {
  try {
    const parsed = JSON.parse(errorText);
    const error = parsed.error || parsed;
    const status = error.status ? `${error.status}: ` : "";
    const message = error.message || errorText;
    return `${status}${message}`.replace(/\s+/g, " ").trim().substring(0, 300);
  } catch (err) {
    return String(errorText || "Unknown Gemini API error").replace(/\s+/g, " ").trim().substring(0, 300);
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(`API timeout (>${timeoutMs}ms)`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleAnalyzeAudio(req, res) {
  const apiKey = getApiKey();
  if (!apiKey) {
    sendError(res, 500, "GEMINI_API_KEY is not configured on the server", "CONFIG_ERROR");
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendError(res, 400, err.message, "BAD_REQUEST");
    return;
  }

  const audio = body.audio;
  const mimeType = String(body.mimeType || "audio/webm").split(";")[0];
  if (!audio || typeof audio !== "string") {
    sendError(res, 400, "Missing base64 audio payload", "BAD_REQUEST");
    return;
  }

  const requestBody = {
    system_instruction: {
      parts: [{ text: SYSTEM_PROMPT }]
    },
    contents: [{
      parts: [
        {
          inline_data: {
            mime_type: mimeType,
            data: audio
          }
        },
        {
          text: "Analyze this 3-second environmental audio clip and return JSON only."
        }
      ]
    }],
    generation_config: {
      temperature: 0.3,
      max_output_tokens: 2048,
      response_mime_type: "application/json",
      // gemini-2.5-flash spends the token budget on thinking by default,
      // truncating the JSON output; disable it for this latency-sensitive path
      thinking_config: { thinking_budget: 0 }
    }
  };

  const url = `${GEMINI_ENDPOINT}/${GEMINI_MODEL}:generateContent?key=${apiKey}`;

  try {
    const geminiResponse = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody)
    }, API_TIMEOUT_MS);

    if (!geminiResponse.ok) {
      const errorText = await geminiResponse.text();
      sendError(res, geminiResponse.status, summarizeGoogleError(errorText), "GEMINI_API_ERROR");
      return;
    }

    const geminiPayload = await geminiResponse.json();
    const textContent = geminiPayload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!textContent) {
      sendError(res, 502, "Gemini response has no text content", "BAD_GATEWAY");
      return;
    }

    const parsed = validateGeminiResult(extractJson(textContent));
    sendJson(res, 200, parsed);
  } catch (err) {
    sendError(res, 504, err.message, "GEMINI_PROXY_TIMEOUT");
  }
}

function serveStatic(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  let pathname = decodeURIComponent(parsedUrl.pathname);
  if (pathname === "/") pathname = "/index.html";

  const filePath = path.normalize(path.join(ROOT, pathname));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (req.method === "HEAD") {
    fs.stat(filePath, (err, stats) => {
      if (err) {
        res.writeHead(err.code === "ENOENT" ? 404 : 500, {
          "Content-Type": "text/plain; charset=utf-8"
        });
        res.end();
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": ext === ".html" ? "no-store" : "no-cache",
        "Content-Length": stats.size
      });
      res.end();
    });
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(err.code === "ENOENT" ? 404 : 500, {
        "Content-Type": "text/plain; charset=utf-8"
      });
      res.end(err.code === "ENOENT" ? "Not found" : "Server error");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-store" : "no-cache"
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url?.startsWith("/api/analyze-audio")) {
    handleAnalyzeAudio(req, res);
    return;
  }

  if (req.method === "GET" || req.method === "HEAD") {
    serveStatic(req, res);
    return;
  }

  res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Method not allowed");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`EchoVibe server listening on http://127.0.0.1:${PORT}`);
});
