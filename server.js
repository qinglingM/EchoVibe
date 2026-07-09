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
const AI_PROVIDER = String(process.env.AI_PROVIDER || "LOCAL").toUpperCase();
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GEMINI_ENDPOINT = process.env.GEMINI_ENDPOINT || "https://generativelanguage.googleapis.com/v1beta/models";
const QWEN_MODEL = process.env.QWEN_MODEL || "qwen-audio-turbo-latest";
const QWEN_ENDPOINT = process.env.QWEN_ENDPOINT || "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
const API_TIMEOUT_MS = Number(process.env.API_TIMEOUT_MS || 25000);
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 8 * 1024 * 1024);
const DATA_DIR = path.join(__dirname, ".data");
const JOURNAL_DB_PATH = path.join(DATA_DIR, "daily_vibes.json");
const MAX_DAILY_FRAGMENTS = Number(process.env.MAX_DAILY_FRAGMENTS || 5);

const SYSTEM_PROMPT = `You are EchoVibe's synesthesia audio analysis engine.
Analyze a short real-world audio clip and return only one JSON object.

States:
- IDLE: quiet indoor ambience, white noise, fan, AC, keyboard, low activity.
- AMBIENT: music, speech, human activity, nature sounds, rain, applause, or any noticeable non-dangerous sound event.
- ALERT: sirens, screams, explosions, earthquake alerts, crashes, or clearly dangerous sounds.

Visual constraints:
- IDLE: cool gray or pale blue, blur_radius_px 60-80, animation_speed_multiplier 0.2-0.6, low pulse.
- AMBIENT: derive the palette from acoustic features. Bass-heavy sounds should lean violet, deep blue, magenta, crimson. Bright treble should lean cyan, mint, acid green, white-gold, yellow. Warm midrange should lean amber, coral, rose. High rhythm or dynamic contrast should create vivid complementary palettes. Avoid repeating the same blue/yellow pair unless the sound truly fits it.
- ALERT: dark red and bright orange-red, blur_radius_px 20-35, animation_speed_multiplier 3.0-5.0.

Acoustic feature hints from the browser may be provided as local_metrics:
- energy, brightness, bassIntensity, midPresence, trebleIntensity, rhythmDensity, dynamicContrast, spectralCentroid.
- Use those hints to make visual_profile sensitive even when state_code remains AMBIENT.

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
    "palette": ["#4A5568", "#718096", "#A7B0C2", "#1E2229"],
    "blur_radius_px": 70,
    "animation_speed_multiplier": 0.6,
    "pulse_intensity": 0.1,
    "shape_complexity": 0.2
  },
  "sound_profile": {
    "energy": 0.1,
    "brightness": 0.1,
    "bass_intensity": 0.1,
    "mid_presence": 0.1,
    "treble_intensity": 0.1,
    "rhythm_density": 0.1,
    "dynamic_contrast": 0.1,
    "mood": "calm"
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

function getQwenApiKey() {
  return process.env.DASHSCOPE_API_KEY || process.env.QWEN_API_KEY || "";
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

function ensureJournalDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(JOURNAL_DB_PATH)) {
    fs.writeFileSync(JOURNAL_DB_PATH, JSON.stringify({ fragments: [] }, null, 2));
  }
}

function readJournalDb() {
  ensureJournalDb();
  try {
    const raw = fs.readFileSync(JOURNAL_DB_PATH, "utf8");
    const data = JSON.parse(raw);
    return Array.isArray(data.fragments) ? data : { fragments: [] };
  } catch {
    return { fragments: [] };
  }
}

function writeJournalDb(data) {
  ensureJournalDb();
  fs.writeFileSync(JOURNAL_DB_PATH, JSON.stringify(data, null, 2));
}

function getDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getMonthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function deriveEmotionTag(stateCode, prompt = "") {
  const text = prompt.toLowerCase();
  if (stateCode === "ALERT") return "urgent";
  if (text.includes("rain") || text.includes("river") || text.includes("blue")) return "clear";
  if (text.includes("music") || text.includes("chatter") || text.includes("warm")) return "warm";
  if (text.includes("crowd") || text.includes("street")) return "lively";
  return stateCode === "AMBIENT" ? "ambient" : "calm";
}

function normalizeFragment(input = {}) {
  const metadata = input.journal_metadata || {};
  const timestamp = Number(input.timestamp || Math.floor(Date.now() / 1000));
  const date = new Date(timestamp * 1000);
  const visualProfile = input.visual_profile || {
    primary_hex: "#4A5568",
    secondary_hex: "#718096",
    blur_radius_px: 70,
    animation_speed_multiplier: 0.6
  };
  const vibePrompt = String(metadata.vibe_prompt || input.vibe_prompt || "Untitled sound memory");

  return {
    id: makeId(),
    timestamp,
    state_code: input.state_code || "AMBIENT",
    vibe_prompt: vibePrompt,
    emotion_tag: input.emotion_tag || deriveEmotionTag(input.state_code, vibePrompt),
    location: input.location || "Unknown",
    visual_profile: visualProfile,
    haptic_profile: input.haptic_profile || null,
    date_key: input.date_key || getDateKey(date),
    created_at: new Date().toISOString(),
    generation_status: "pending",
    media: null
  };
}

function summarizeFragments(fragments) {
  const sorted = [...fragments].sort((a, b) => b.timestamp - a.timestamp);
  const states = new Set(sorted.map((item) => item.state_code));
  const colors = new Set(sorted.map((item) => item.visual_profile?.primary_hex).filter(Boolean));
  return {
    count: sorted.length,
    states: [...states],
    colors: [...colors],
    latest: sorted[0] || null
  };
}

function buildGeneratedMedia(fragmentGroup, dateKey) {
  const fragments = [...fragmentGroup].sort((a, b) => a.timestamp - b.timestamp);
  const primary = fragments[0]?.visual_profile?.primary_hex || "#F5A623";
  const secondary = fragments.at(-1)?.visual_profile?.secondary_hex || "#06b6d4";
  const accent = fragments.find((item) => item.state_code === "ALERT")?.visual_profile?.primary_hex || "#ec4899";
  const title = fragments.length === 1
    ? "你今天听到了一种颜色的声音"
    : `你今天听到了 ${fragments.length} 种颜色的声音`;
  const prompts = fragments.map((item) => item.vibe_prompt).filter(Boolean);
  const poem = prompts.length
    ? prompts.slice(0, 3).join(" / ")
    : "A quiet archive of the day's acoustic colors.";

  return {
    status: "ready",
    type: "generated-card",
    generated_at: new Date().toISOString(),
    title,
    poem,
    palette: [primary, secondary, accent],
    aspect_ratio: "3:4",
    share_text: `${title}。${poem}`,
    engine: "local-placeholder"
  };
}

function handleGetJournal(req, res, parsedUrl) {
  const dateKey = parsedUrl.searchParams.get("date") || getDateKey();
  const db = readJournalDb();
  const fragments = db.fragments
    .filter((item) => item.date_key === dateKey)
    .sort((a, b) => b.timestamp - a.timestamp);
  sendJson(res, 200, {
    date_key: dateKey,
    fragments,
    summary: summarizeFragments(fragments),
    max_daily_fragments: MAX_DAILY_FRAGMENTS
  });
}

function handleRuntimeConfig(req, res) {
  sendJson(res, 200, {
    ai_provider: AI_PROVIDER,
    qwen_model: QWEN_MODEL,
    gemini_model: GEMINI_MODEL,
    semantic_min_interval_ms: Number(process.env.SEMANTIC_MIN_INTERVAL_MS || 12000)
  });
}

function handleGetJournalMonth(req, res, parsedUrl) {
  const monthKey = parsedUrl.searchParams.get("month") || getMonthKey();
  const db = readJournalDb();
  const days = {};

  for (const fragment of db.fragments) {
    if (!fragment.date_key?.startsWith(monthKey)) continue;
    if (!days[fragment.date_key]) days[fragment.date_key] = [];
    days[fragment.date_key].push(fragment);
  }

  const result = Object.fromEntries(
    Object.entries(days).map(([dateKey, fragments]) => [dateKey, summarizeFragments(fragments)])
  );

  sendJson(res, 200, { month: monthKey, days: result });
}

async function handleSaveJournal(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendError(res, 400, err.message, "BAD_REQUEST");
    return;
  }

  const fragment = normalizeFragment(body);
  const db = readJournalDb();
  const todayCount = db.fragments.filter((item) => item.date_key === fragment.date_key).length;
  if (todayCount >= MAX_DAILY_FRAGMENTS) {
    sendJson(res, 200, {
      saved: false,
      reason: "DAILY_LIMIT_REACHED",
      today_count: todayCount,
      max_daily_fragments: MAX_DAILY_FRAGMENTS
    });
    return;
  }

  db.fragments.push(fragment);
  writeJournalDb(db);
  sendJson(res, 201, {
    saved: true,
    fragment,
    today_count: todayCount + 1,
    max_daily_fragments: MAX_DAILY_FRAGMENTS
  });
}

async function handleGenerateJournal(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendError(res, 400, err.message, "BAD_REQUEST");
    return;
  }

  const dateKey = body.date_key || getDateKey();
  const db = readJournalDb();
  const fragments = db.fragments.filter((item) => item.date_key === dateKey);
  if (!fragments.length) {
    sendError(res, 404, "No journal fragments for this date", "NOT_FOUND");
    return;
  }

  const media = buildGeneratedMedia(fragments, dateKey);
  db.fragments = db.fragments.map((item) => (
    item.date_key === dateKey
      ? { ...item, generation_status: "ready", media }
      : item
  ));
  writeJournalDb(db);
  sendJson(res, 200, {
    date_key: dateKey,
    media,
    fragments: db.fragments.filter((item) => item.date_key === dateKey).sort((a, b) => b.timestamp - a.timestamp)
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

function paletteFromMetrics(metrics = {}) {
  const bass = clamp(metrics.bassIntensity, 0, 1, 0);
  const mid = clamp(metrics.midPresence, 0, 1, 0);
  const treble = clamp(metrics.trebleIntensity, 0, 1, 0);
  const bright = clamp(metrics.brightness, 0, 1, 0);
  const rhythm = clamp(metrics.rhythmDensity, 0, 1, 0);
  const contrast = clamp(metrics.dynamicContrast, 0, 1, 0);

  if (bass > 0.46 && treble > 0.32) return ["#7C3AED", "#06B6D4", "#FACC15", "#EC4899"];
  if (bass > 0.5) return ["#1E1B4B", "#7C2D12", "#BE123C", "#F97316"];
  if (treble > 0.48 || bright > 0.52) return ["#22D3EE", "#A3E635", "#FDE047", "#F0FDFA"];
  if (rhythm > 0.44 || contrast > 0.38) return ["#EC4899", "#F97316", "#FACC15", "#14B8A6"];
  if (mid > 0.36) return ["#F59E0B", "#FB7185", "#EF4444", "#06B6D4"];
  return ["#06B6D4", "#3B82F6", "#8B5CF6", "#10B981"];
}

function moodFromMetrics(metrics = {}) {
  if ((metrics.rhythmDensity || 0) > 0.55) return "kinetic";
  if ((metrics.bassIntensity || 0) > 0.48) return "deep";
  if ((metrics.brightness || 0) > 0.5) return "bright";
  if ((metrics.dynamicContrast || 0) > 0.42) return "volatile";
  return "fluid";
}

function buildLocalAnalysis(localMetrics = {}, reason = "local feature engine") {
  const {
    avgVol = 0,
    maxVol = 0,
    energy = 0,
    brightness = 0,
    bassIntensity = 0,
    midPresence = 0,
    trebleIntensity = 0,
    rhythmDensity = 0,
    dynamicContrast = 0
  } = localMetrics;
  const burstVol = Math.max(0, maxVol - avgVol);
  const palette = paletteFromMetrics(localMetrics);
  const vividness = Math.max(energy, rhythmDensity, dynamicContrast, maxVol / 36);
  let state = "IDLE";
  let visual = {
    primary_hex: "#4A5568",
    secondary_hex: "#718096",
    palette: ["#4A5568", "#718096", "#A7B0C2", "#1E2229"],
    blur_radius_px: 70,
    animation_speed_multiplier: 0.6,
    pulse_intensity: 0.08,
    shape_complexity: 0.18
  };
  let haptic = { pattern_id: "P_NONE", amplitude: 0, interval_ms: 0 };
  let vibePrompt = "null";

  if (maxVol >= 30 || energy >= 0.78 || (maxVol >= 23 && dynamicContrast >= 0.42)) {
    state = "ALERT";
    visual = {
      primary_hex: "#FF3B30",
      secondary_hex: palette[1],
      palette: ["#FF3B30", "#FF7A18", "#FACC15", "#7F1D1D"],
      blur_radius_px: 26,
      animation_speed_multiplier: 4.6,
      pulse_intensity: 1,
      shape_complexity: 0.92
    };
    haptic = { pattern_id: "P_SOS", amplitude: 255, interval_ms: 60 };
    vibePrompt = `A high energy sound event with sharp dynamic contrast. [${reason}]`;
  } else if (maxVol >= 4.5 || avgVol >= 2.4 || burstVol >= 2.8 || vividness >= 0.18) {
    state = "AMBIENT";
    visual = {
      primary_hex: palette[0],
      secondary_hex: palette[1],
      palette,
      blur_radius_px: Math.round(64 - Math.min(1, vividness) * 28),
      animation_speed_multiplier: 0.75 + Math.min(1, vividness) * 2.6,
      pulse_intensity: Math.min(1, 0.18 + vividness * 0.82),
      shape_complexity: Math.min(1, 0.25 + brightness * 0.35 + rhythmDensity * 0.4)
    };
    haptic = {
      pattern_id: rhythmDensity > 0.45 ? "P_HEARTBEAT" : "P_WAVE",
      amplitude: Math.min(220, Math.round(avgVol * 4 + energy * 140 + 35)),
      interval_ms: Math.round(Math.max(280, 900 - rhythmDensity * 420))
    };
    vibePrompt = `A ${moodFromMetrics(localMetrics)} acoustic scene rendered as responsive liquid color. [${reason}]`;
  }

  return {
    timestamp: Math.floor(Date.now() / 1000),
    state_code: state,
    haptic_profile: haptic,
    visual_profile: visual,
    sound_profile: {
      energy: Math.min(1, energy || maxVol / 34),
      brightness,
      bass_intensity: bassIntensity,
      mid_presence: midPresence,
      treble_intensity: trebleIntensity,
      rhythm_density: rhythmDensity,
      dynamic_contrast: dynamicContrast,
      mood: state === "ALERT" ? "urgent" : moodFromMetrics(localMetrics)
    },
    journal_metadata: {
      should_record: state !== "IDLE",
      vibe_prompt: vibePrompt
    },
    _provider: "LOCAL"
  };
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
  data.visual_profile.pulse_intensity = clamp(data.visual_profile.pulse_intensity, 0, 1, 0.2);
  data.visual_profile.shape_complexity = clamp(data.visual_profile.shape_complexity, 0, 1, 0.3);
  if (!Array.isArray(data.visual_profile.palette) || data.visual_profile.palette.length < 4) {
    data.visual_profile.palette = [
      data.visual_profile.primary_hex || "#06B6D4",
      data.visual_profile.secondary_hex || "#F59E0B",
      "#EC4899",
      "#7C3AED"
    ];
  }
  data.visual_profile.primary_hex = data.visual_profile.primary_hex || data.visual_profile.palette[0];
  data.visual_profile.secondary_hex = data.visual_profile.secondary_hex || data.visual_profile.palette[1];
  data.haptic_profile.amplitude = clamp(data.haptic_profile.amplitude, 0, 255, 0);

  if (!data.sound_profile) {
    data.sound_profile = {
      energy: 0,
      brightness: 0,
      bass_intensity: 0,
      mid_presence: 0,
      treble_intensity: 0,
      rhythm_density: 0,
      dynamic_contrast: 0,
      mood: data.state_code === "AMBIENT" ? "fluid" : "calm"
    };
  }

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

async function analyzeWithGemini(audio, mimeType, localMetrics) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured on the server");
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
          text: `Analyze this 3-second environmental audio clip and return JSON only. Browser local_metrics: ${JSON.stringify(localMetrics).slice(0, 900)}`
        }
      ]
    }],
    generation_config: {
      temperature: 0.3,
      max_output_tokens: 2048,
      response_mime_type: "application/json",
      thinking_config: { thinking_budget: 0 }
    }
  };

  const url = `${GEMINI_ENDPOINT}/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requestBody)
  }, API_TIMEOUT_MS);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(summarizeGoogleError(errorText));
  }

  const payload = await response.json();
  const textContent = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!textContent) {
    throw new Error("Gemini response has no text content");
  }

  return validateGeminiResult(extractJson(textContent));
}

function extractQwenText(payload) {
  const output = payload.output || payload;
  const choices = output.choices || payload.choices || [];
  const content = choices[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => part.text || part.content || "").join("");
  }
  const text = output.text || payload.text;
  if (typeof text === "string") return text;
  throw new Error("Qwen response has no text content");
}

async function analyzeWithQwen(audio, mimeType, localMetrics) {
  const apiKey = getQwenApiKey();
  if (!apiKey) {
    throw new Error("DASHSCOPE_API_KEY or QWEN_API_KEY is not configured on the server");
  }

  const dataUrl = `data:${mimeType};base64,${audio}`;
  const requestBody = {
    model: QWEN_MODEL,
    input: {
      messages: [
        {
          role: "system",
          content: [{ text: SYSTEM_PROMPT }]
        },
        {
          role: "user",
          content: [
            { audio: dataUrl },
            { text: `Analyze this 3-second environmental audio clip and return JSON only. Browser local_metrics: ${JSON.stringify(localMetrics).slice(0, 900)}` }
          ]
        }
      ]
    },
    parameters: {
      result_format: "message",
      temperature: 0.3
    }
  };

  const response = await fetchWithTimeout(QWEN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify(requestBody)
  }, API_TIMEOUT_MS);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(errorText.replace(/\s+/g, " ").trim().substring(0, 300));
  }

  const payload = await response.json();
  return validateGeminiResult(extractJson(extractQwenText(payload)));
}

async function handleAnalyzeAudio(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendError(res, 400, err.message, "BAD_REQUEST");
    return;
  }

  const audio = body.audio;
  const localMetrics = body.localMetrics || {};
  const mimeType = String(body.mimeType || "audio/webm").split(";")[0];
  if (!audio || typeof audio !== "string") {
    sendError(res, 400, "Missing base64 audio payload", "BAD_REQUEST");
    return;
  }

  if (AI_PROVIDER === "LOCAL") {
    sendJson(res, 200, buildLocalAnalysis(localMetrics, "server local provider"));
    return;
  }

  try {
    const parsed = AI_PROVIDER === "QWEN"
      ? await analyzeWithQwen(audio, mimeType, localMetrics)
      : await analyzeWithGemini(audio, mimeType, localMetrics);
    sendJson(res, 200, { ...parsed, _provider: AI_PROVIDER });
  } catch (err) {
    const local = buildLocalAnalysis(localMetrics, `${AI_PROVIDER} unavailable: ${err.message}`);
    sendJson(res, 200, {
      ...local,
      _fallback: true,
      _fallback_status: AI_PROVIDER,
      _fallback_reason: err.message
    });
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
  const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (req.method === "POST" && req.url?.startsWith("/api/analyze-audio")) {
    handleAnalyzeAudio(req, res);
    return;
  }

  if (req.method === "GET" && parsedUrl.pathname === "/api/journal") {
    handleGetJournal(req, res, parsedUrl);
    return;
  }

  if (req.method === "GET" && parsedUrl.pathname === "/api/runtime-config") {
    handleRuntimeConfig(req, res);
    return;
  }

  if (req.method === "GET" && parsedUrl.pathname === "/api/journal/month") {
    handleGetJournalMonth(req, res, parsedUrl);
    return;
  }

  if (req.method === "POST" && parsedUrl.pathname === "/api/journal") {
    handleSaveJournal(req, res);
    return;
  }

  if (req.method === "POST" && parsedUrl.pathname === "/api/journal/generate") {
    handleGenerateJournal(req, res);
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
