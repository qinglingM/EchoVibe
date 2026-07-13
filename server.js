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
const QWEN_MODEL = process.env.QWEN_MODEL || "qwen3.5-omni-plus-2026-03-15";
const QWEN_ENDPOINT = process.env.QWEN_ENDPOINT || "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
const QWEN_IMAGE_ENDPOINT = process.env.QWEN_IMAGE_ENDPOINT || "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
const API_TIMEOUT_MS = Number(process.env.API_TIMEOUT_MS || 75000);
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 8 * 1024 * 1024);
const DATA_DIR = path.join(__dirname, ".data");
const JOURNAL_DB_PATH = path.join(DATA_DIR, "daily_vibes.json");
const GENERATED_IMAGE_DIR = path.join(DATA_DIR, "generated-images");
const IMAGE_PROMPT_LOG_PATH = path.join(ROOT, "image-prompts-log.txt");
const MAX_DAILY_FRAGMENTS = Number(process.env.MAX_DAILY_FRAGMENTS || 5);
let activeImageProvider = normalizeImageProvider(process.env.IMAGE_PROVIDER || "GEMINI");

const SYSTEM_PROMPT = `You are EchoVibe's synesthesia audio analysis engine.
Analyze a short real-world audio clip and return only one JSON object.

States:
- IDLE: quiet indoor ambience, white noise, fan, AC, keyboard, low activity.
- AMBIENT: music, speech, human activity, nature sounds, rain, applause, or any noticeable non-dangerous sound event.
- ALERT: sirens, screams, explosions, earthquake alerts, crashes, or clearly dangerous sounds.

Sound identity:
- Identify the likely sound source using sound_identity.sound_label, sound_identity.sound_category, and confidence 0.0-1.0.
- If uncertain, use a broad label such as "quiet room", "distant ambience", "human activity", or "sharp alert sound".

State:
- Keep root state_code as one of IDLE, AMBIENT, ALERT for runtime compatibility.
- Also return state.state_code as IDLE, ACTIVE, or ALERT. Map AMBIENT to ACTIVE.
- attention_level should be LOW, MEDIUM, HIGH, or CRITICAL.

Visual translator:
- Return visual_profile as nested color/material/shape/motion/particles/composition objects.
- Also include compatibility aliases directly on visual_profile: primary_hex, secondary_hex, palette, blur_radius_px, animation_speed_multiplier, pulse_intensity, shape_complexity.
- IDLE: cool gray or pale blue, blur_radius_px 60-80, animation_speed_multiplier 0.2-0.6, low pulse.
- AMBIENT/ACTIVE: derive the palette from acoustic features. Bass-heavy sounds should lean violet, deep blue, magenta, crimson. Bright treble should lean cyan, mint, acid green, white-gold, yellow. Warm midrange should lean amber, coral, rose. High rhythm or dynamic contrast should create vivid complementary palettes. Avoid repeating the same blue/yellow pair unless the sound truly fits it.
- ALERT: dark red and bright orange-red, blur_radius_px 20-35, animation_speed_multiplier 3.0-5.0.

Acoustic feature hints from the browser may be provided as local_metrics:
- energy, brightness, bassIntensity, midPresence, trebleIntensity, rhythmDensity, dynamicContrast, spectralCentroid.
- Use those hints to make visual_profile sensitive even when state_code remains AMBIENT.

Emotional dimensions (emotional_profile) — the heart of the response.
Score how the sound FEELS, not what it literally is. Each value 0.0-1.0:
- warmth: 1.0 = warm (cat purr, laughter, playground, spring morning) / 0.0 = cold (wind, empty street, machinery, deep night echo).
- energy: 1.0 = excited (playground, running, festival, cheering) / 0.0 = calm (rain, breeze, distant birdsong).
- softness: 1.0 = soft & rounded (purr, whisper, gentle voice) / 0.0 = sharp & gritty (metal scrape, siren, mechanical friction).
- intimacy: 1.0 = close and personal, right beside the listener (pet nearby, soft laugh at your side) / 0.0 = belongs to the whole open space (park ambience, crowd, flock of birds).
- density: 1.0 = dense & crowded (market, festival, busy spring park) / 0.0 = sparse (a single bird call, one meow, one drip).
- mood_keywords: 2-4 short machine-readable axis labels for the emotional coordinates, such as ["cool", "calm", "soft", "sparse"].
- display_mood_words: 2-3 short UI display words that are poetic, sensory, and specific to THIS audio. Do not choose from examples or a fixed list. Do not use generic axis words such as calm, soft, cool, warm, sparse, dense, ambient, energetic, lively, sharp, loud, close, crowded, urgent. Prefer words that describe texture, motion, distance, pressure, and atmosphere.

Haptic mapping must follow the emotion, not only the state:
- soft & intimate (purr, whisper): "P_TAP", amplitude 30-80, interval_ms 900-1500 — a single soft tap that slowly fades.
- lively & dense (playground, festival): "P_HEARTBEAT", amplitude 90-160, interval_ms 350-600.
- calm open ambience (rain, breeze): "P_WAVE", amplitude 40-90, interval_ms 700-1000.
- ALERT danger: "P_SOS", amplitude 255, interval_ms 50-120.

journal_card — a poetic memory card for the synesthesia journal:
- title: short evocative name for this sound memory, e.g. "Soft Little Calling".
- description: 1-2 sentences about how the sound FELT, e.g. "A small warm sound, close and gentle, like a tiny life brushing against you."
- The title and description must match this exact audio result, not a reusable placeholder such as Calm Room or Living Sound Color.
- Set both to null when state_code is IDLE and nothing is worth remembering.

Prompt generation:
- generation.visual_prompt must be a final English prompt composed from the JSON, not the raw JSON.
- Use this fixed style lock: abstract emotional visualization of sound, not literal source; soft warm glow aesthetic; highly translucent layered forms; liquid glass diffusion; soft luminous atmosphere; delicate glowing particles; elegant abstract organic shapes; dark atmospheric background; premium minimal emotional design.
- Avoid literal objects, animals, people, icons, symbols, text, UI elements, sphere, orb shapes, ellipse boundaries, circular rings, frames, borders, rounded rectangles, cards, panels, and container outlines.

Output schema:
{
  "timestamp": 1715123456,
  "sound_identity": {
    "sound_label": "quiet room",
    "sound_category": "ambient",
    "confidence": 0.8
  },
  "state": {
    "state_code": "IDLE",
    "attention_level": "LOW"
  },
  "state_code": "IDLE",
  "haptic_profile": {
    "pattern_id": "P_NONE",
    "amplitude": 0,
    "interval_ms": 0
  },
  "visual_profile": {
    "color": {
      "temperature": "cool",
      "primary_hex": "#4A5568",
      "secondary_hex": "#718096",
      "accent_hex": "#A7B0C2",
      "palette": ["#4A5568", "#718096", "#A7B0C2", "#1E2229"]
    },
    "material": {
      "style_id": "soft_warm_glow",
      "transparency": 0.9,
      "blur_radius": 70,
      "texture": "soft_translucent_silk",
      "edge_quality": "rounded_soft",
      "surface": "liquid_glass_diffusion"
    },
    "shape": {
      "shape_family": ["flow", "mist"],
      "shape_complexity": 0.2,
      "symmetry": 0.5,
      "center_of_mass": "center",
      "expansion_level": 0.2,
      "random_seed": 48372
    },
    "motion": {
      "speed": 0.25,
      "movement": "slow_gentle_pulse",
      "flow_direction": "inward_outward",
      "pulse_intensity": 0.1
    },
    "particles": {
      "density": 0.12,
      "size": "small",
      "brightness": 0.25,
      "movement": "slow_float"
    },
    "composition": {
      "layout": "center_focused",
      "space": "intimate",
      "visual_weight": "soft_center_glow"
    },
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
  "emotional_profile": {
    "warmth": 0.3,
    "energy": 0.1,
    "softness": 0.6,
    "intimacy": 0.4,
    "density": 0.15,
    "mood_keywords": ["calm", "soft", "sparse"],
    "display_mood_words": ["<sensory-ui-word>", "<sensory-ui-word>"]
  },
  "journal_card": {
    "title": null,
    "description": null
  },
  "journal": {
    "should_record": false,
    "title": null,
    "description": null
  },
  "journal_metadata": {
    "should_record": false,
    "vibe_prompt": "null"
  },
  "generation": {
    "style_lock": "soft_warm_glow",
    "variation_mode": "controlled_random",
    "avoid": ["sphere", "orb", "literal_object", "animal_shape", "text", "icon"],
    "visual_prompt": "Create an abstract emotional visualization of sound..."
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

function getQwenImageApiKey() {
  return process.env.QWEN_IMAGE_API_KEY || process.env.DASHSCOPE_API_KEY || process.env.QWEN_API_KEY || "";
}

function getNanoBananaApiKey() {
  return process.env.NANOBANANA_API_KEY || "";
}

function getWanxApiKey() {
  return process.env.WANX_API_KEY || process.env.DASHSCOPE_API_KEY || "";
}

function getGeminiImageApiKey() {
  return process.env.GEMINI_IMAGE_API_KEY || process.env.GEMINI_API_KEY || "";
}

function createRequestId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeImageProvider(provider) {
  const value = String(provider || "").trim().toUpperCase();
  if (value === "QWEN" || value === "QWEN_IMAGE" || value === "QWEN-IMAGE") return "QWEN";
  if (value === "GEMINI" || value === "GOOGLE") return "GEMINI";
  if (value === "WANX" || value === "TONGYI_WANXIANG") return "WANX";
  if (value === "NANOBANANA" || value === "NANO_BANANA") return "NANOBANANA";
  if (value === "AUTO") return "AUTO";
  return "GEMINI";
}

function getQwenImageModel() {
  return process.env.QWEN_IMAGE_MODEL || "qwen-image-2.0-pro";
}

function getImageProviderConfig() {
  if (activeImageProvider === "QWEN" && getQwenImageApiKey()) {
    return {
      provider: "qwen",
      model: getQwenImageModel()
    };
  }

  if (activeImageProvider === "GEMINI" && getGeminiImageApiKey()) {
    return {
      provider: "gemini",
      model: process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image-preview"
    };
  }

  if (activeImageProvider === "WANX" && getWanxApiKey()) {
    return {
      provider: "wanx",
      model: process.env.WANX_MODEL || "wanx2.1-t2i-plus"
    };
  }

  if (activeImageProvider === "NANOBANANA" && getNanoBananaApiKey()) {
    return {
      provider: "nanobanana",
      model: process.env.NANOBANANA_MODEL || "google/nano-banana-pro/text-to-image"
    };
  }

  if (activeImageProvider === "AUTO") {
    if (getQwenImageApiKey()) {
      return {
        provider: "qwen",
        model: getQwenImageModel()
      };
    }
    if (getGeminiImageApiKey()) {
      return {
        provider: "gemini",
        model: process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image-preview"
      };
    }
    if (getWanxApiKey()) {
      return {
        provider: "wanx",
        model: process.env.WANX_MODEL || "wanx2.1-t2i-plus"
      };
    }
    if (getNanoBananaApiKey()) {
      return {
        provider: "nanobanana",
        model: process.env.NANOBANANA_MODEL || "google/nano-banana-pro/text-to-image"
      };
    }
  }

  return {
    provider: "local-placeholder",
    model: "none"
  };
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

function appendImagePromptLog(entry = {}) {
  try {
    const lines = [
      "\n================================================================================",
      `timestamp: ${new Date().toISOString()}`,
      `request_id: ${entry.requestId || "unknown"}`,
      `status: ${entry.status || "unknown"}`,
      `engine: ${entry.engine || "unknown"}`,
      `prompt_mode: ${entry.promptMode || "unknown"}`,
      `image_url: ${entry.imageUrl || ""}`,
      `error: ${entry.error || ""}`,
      "",
      "audio_values:",
      JSON.stringify(entry.values || null, null, 2),
      "",
      "classifier_flags:",
      JSON.stringify(entry.flags || null, null, 2),
      "",
      "visual_instructions:",
      JSON.stringify(entry.instructions || null, null, 2),
      "",
      "raw_prompt:",
      entry.rawPrompt || "",
      "",
      "audio_template_prompt:",
      entry.prompt || "",
      "",
      "final_provider_prompt:",
      entry.finalProviderPrompt || "",
      "================================================================================\n"
    ];
    fs.appendFileSync(IMAGE_PROMPT_LOG_PATH, lines.join("\n"), "utf8");
  } catch (err) {
    console.warn(`[ImagePromptLog] Failed to append prompt log: ${err.message}`);
  }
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

function visualPrimary(visual = {}, fallback = "#F5A623") {
  return visual.primary_hex || visual.color?.primary_hex || visual.color?.palette?.[0] || visual.palette?.[0] || fallback;
}

function visualSecondary(visual = {}, fallback = "#06b6d4") {
  return visual.secondary_hex || visual.color?.secondary_hex || visual.color?.palette?.[1] || visual.palette?.[1] || fallback;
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
  const vibePrompt = String(input.generation?.visual_prompt || metadata.vibe_prompt || input.vibe_prompt || "Untitled sound memory");

  return {
    id: makeId(),
    timestamp,
    state_code: input.state_code || "AMBIENT",
    vibe_prompt: vibePrompt,
    emotion_tag: input.emotion_tag || deriveEmotionTag(input.state_code, vibePrompt),
    location: input.location || "Unknown",
    visual_profile: visualProfile,
    haptic_profile: input.haptic_profile || null,
    sound_identity: input.sound_identity || null,
    sound_profile: input.sound_profile || null,
    emotional_profile: input.emotional_profile || null,
    generation: input.generation || null,
    journal_card: normalizeJournalCard(input.journal_card || input.journal),
    date_key: input.date_key || getDateKey(date),
    created_at: new Date().toISOString(),
    generation_status: "pending",
    media: null
  };
}

function summarizeFragments(fragments) {
  const sorted = [...fragments].sort((a, b) => b.timestamp - a.timestamp);
  const states = new Set(sorted.map((item) => item.state_code));
  const colors = new Set(sorted.map((item) => visualPrimary(item.visual_profile, "")).filter(Boolean));
  return {
    count: sorted.length,
    states: [...states],
    colors: [...colors],
    latest: sorted[0] || null
  };
}

function buildGeneratedMedia(fragmentGroup, dateKey) {
  const fragments = [...fragmentGroup].sort((a, b) => a.timestamp - b.timestamp);
  const primary = visualPrimary(fragments[0]?.visual_profile, "#F5A623");
  const secondary = visualSecondary(fragments.at(-1)?.visual_profile, "#06b6d4");
  const accent = visualPrimary(fragments.find((item) => item.state_code === "ALERT")?.visual_profile, "#ec4899");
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
  const imageProvider = getImageProviderConfig();
  sendJson(res, 200, {
    ai_provider: AI_PROVIDER,
    qwen_model: QWEN_MODEL,
    gemini_model: GEMINI_MODEL,
    image_provider: imageProvider.provider,
    image_model: imageProvider.model,
    image_provider_mode: activeImageProvider.toLowerCase(),
    semantic_min_interval_ms: Number(process.env.SEMANTIC_MIN_INTERVAL_MS || 8000),
    semantic_significant_delta: Number(process.env.SEMANTIC_SIGNIFICANT_DELTA || 0.10)
  });
}

async function handleSetImageProvider(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendError(res, 400, err.message, "BAD_REQUEST");
    return;
  }

  const requestedProvider = String(body.provider || "").trim().toUpperCase();
  const supportedInputs = new Set(["QWEN", "QWEN_IMAGE", "QWEN-IMAGE", "GEMINI", "GOOGLE", "WANX", "TONGYI_WANXIANG", "NANOBANANA", "NANO_BANANA", "AUTO"]);
  if (!supportedInputs.has(requestedProvider)) {
    sendError(res, 400, "Unsupported image provider", "BAD_REQUEST");
    return;
  }

  const nextProvider = normalizeImageProvider(requestedProvider);
  activeImageProvider = nextProvider;
  const imageProvider = getImageProviderConfig();
  console.log(`[EchoVibe API][ImageProvider] active=${activeImageProvider} engine=${imageProvider.provider} model=${imageProvider.model}`);
  sendJson(res, 200, {
    success: true,
    image_provider_mode: activeImageProvider.toLowerCase(),
    image_provider: imageProvider.provider,
    image_model: imageProvider.model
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

async function handleGenerateImage(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendError(res, 400, err.message, "BAD_REQUEST");
    return;
  }

  const audioJson = body.audio_json && typeof body.audio_json === "object" ? body.audio_json : null;
  const rawPrompt = typeof body.prompt === "string" ? body.prompt : "";
  const promptDebug = audioJson ? buildInstructionSetFromAudioJson(audioJson) : null;
  const prompt = audioJson ? buildAudioDrivenImagePrompt(audioJson) : rawPrompt;
  if (!prompt || typeof prompt !== "string") {
    sendError(res, 400, "Missing prompt or audio_json", "BAD_REQUEST");
    return;
  }
  const promptMode = audioJson ? "audio-json-template" : "raw-prompt";
  const finalProviderPrompt = buildImmersiveImagePrompt(prompt);

  if (body.dry_run === true) {
    sendJson(res, 200, {
      success: true,
      dry_run: true,
      prompt_mode: promptMode,
      values: promptDebug?.values || null,
      flags: promptDebug?.flags || null,
      instructions: promptDebug?.instructions || null,
      prompt,
      immersive_prompt: finalProviderPrompt
    });
    return;
  }

  const requestId = createRequestId("image");
  const preferredImageProvider = activeImageProvider;
  let imageUrl = null;
  let engine = "none";
  let model = "none";

  const tryImageProvider = async (provider) => {
    if (provider === "QWEN") {
      model = getQwenImageModel();
      console.log(`[EchoVibe API][ImageModel][START] ${requestId} engine=qwen model=${model} prompt_mode=${promptMode}`);
      imageUrl = await generateWithQwenImage(prompt);
      engine = "qwen";
      return true;
    }
    if (provider === "GEMINI") {
      model = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image-preview";
      console.log(`[EchoVibe API][ImageModel][START] ${requestId} engine=gemini model=${model} prompt_mode=${promptMode}`);
      imageUrl = await generateWithGeminiImage(prompt);
      engine = "gemini";
      return true;
    }
    if (provider === "WANX") {
      model = process.env.WANX_MODEL || "wanx2.1-t2i-plus";
      console.log(`[EchoVibe API][ImageModel][START] ${requestId} engine=wanx model=${model} prompt_mode=${promptMode}`);
      imageUrl = await generateWithWanx(prompt);
      engine = "wanx";
      return true;
    }
    if (provider === "NANOBANANA") {
      model = process.env.NANOBANANA_MODEL || "google/nano-banana-pro/text-to-image";
      console.log(`[EchoVibe API][ImageModel][START] ${requestId} engine=nanobanana model=${model} prompt_mode=${promptMode}`);
      imageUrl = await generateWithNanoBanana(prompt);
      engine = "nanobanana";
      return true;
    }
    return false;
  };

  const providers = preferredImageProvider === "AUTO"
    ? ["QWEN", "GEMINI", "WANX", "NANOBANANA"]
    : [preferredImageProvider];

  for (const provider of providers) {
    try {
      await tryImageProvider(provider);
      if (imageUrl) break;
    } catch (err) {
      console.error(`[${provider}Image] Live image generation failed:`, err.message);
      if (preferredImageProvider !== "AUTO") break;
    }
  }

  if (imageUrl) {
    appendImagePromptLog({
      requestId,
      status: "success",
      engine,
      promptMode,
      imageUrl,
      rawPrompt,
      prompt,
      finalProviderPrompt,
      values: promptDebug?.values || null,
      flags: promptDebug?.flags || null,
      instructions: promptDebug?.instructions || null
    });
    console.log(`[EchoVibe API][ImageModel][END] ${requestId} engine=${engine}`);
    sendJson(res, 200, {
      success: true,
      image_url: imageUrl,
      engine,
      model,
      request_id: requestId,
      prompt_mode: promptMode,
      prompt_preview: prompt.replace(/\s+/g, " ").trim().slice(0, 260)
    });
  } else {
    appendImagePromptLog({
      requestId,
      status: "failed",
      engine,
      promptMode,
      error: "Failed to generate image from prompt",
      rawPrompt,
      prompt,
      finalProviderPrompt,
      values: promptDebug?.values || null,
      flags: promptDebug?.flags || null,
      instructions: promptDebug?.instructions || null
    });
    console.error(`[EchoVibe API][ImageModel][ERROR] ${requestId} no image generated`);
    sendError(res, 500, "Failed to generate image from prompt", "SERVER_ERROR");
  }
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

  const wanxApiKey = getWanxApiKey();
  const nanoApiKey = getNanoBananaApiKey();
  let media;
  const requestId = createRequestId("journal-image");

  const targetFragment = fragments.find((item) => item.vibe_prompt && item.vibe_prompt !== "null") || fragments[0];
  const prompt = targetFragment.vibe_prompt || "Create a single abstract emotional form generated from sound emotion.";

  if (wanxApiKey) {
    try {
      console.log(`[EchoVibe API][ImageModel][START] ${requestId} trigger=journal engine=wanx model=${process.env.WANX_MODEL || "wanx2.1-t2i-plus"}`);
      const imageUrl = await generateWithWanx(prompt);
      const baseMedia = buildGeneratedMedia(fragments, dateKey);
      media = {
        ...baseMedia,
        image_url: imageUrl,
        engine: "wanx"
      };
    } catch (err) {
      console.error("[Wanx] Image generation failed, trying NanoBanana:", err.message);
      if (nanoApiKey) {
        try {
          console.log(`[EchoVibe API][ImageModel][FALLBACK] ${requestId} trigger=journal engine=nanobanana model=${process.env.NANOBANANA_MODEL || "google/nano-banana-pro/text-to-image"}`);
          const imageUrl = await generateWithNanoBanana(prompt);
          const baseMedia = buildGeneratedMedia(fragments, dateKey);
          media = {
            ...baseMedia,
            image_url: imageUrl,
            engine: "nanobanana"
          };
        } catch (nbErr) {
          console.error("[NanoBanana] Fallback image generation also failed:", nbErr.message);
          const baseMedia = buildGeneratedMedia(fragments, dateKey);
          media = {
            ...baseMedia,
            error: nbErr.message,
            engine: "local-placeholder"
          };
        }
      } else {
        const baseMedia = buildGeneratedMedia(fragments, dateKey);
        media = {
          ...baseMedia,
          error: err.message,
          engine: "local-placeholder"
        };
      }
    }
  } else if (nanoApiKey) {
    try {
      console.log(`[EchoVibe API][ImageModel][START] ${requestId} trigger=journal engine=nanobanana model=${process.env.NANOBANANA_MODEL || "google/nano-banana-pro/text-to-image"}`);
      const imageUrl = await generateWithNanoBanana(prompt);
      const baseMedia = buildGeneratedMedia(fragments, dateKey);
      media = {
        ...baseMedia,
        image_url: imageUrl,
        engine: "nanobanana"
      };
    } catch (err) {
      console.error("[NanoBanana] Image generation failed, falling back to placeholder:", err.message);
      const baseMedia = buildGeneratedMedia(fragments, dateKey);
      media = {
        ...baseMedia,
        error: err.message,
        engine: "local-placeholder"
      };
    }
  } else {
    console.log(`[EchoVibe API][ImageModel][SKIP] ${requestId} trigger=journal engine=local-placeholder`);
    media = buildGeneratedMedia(fragments, dateKey);
  }

  db.fragments = db.fragments.map((item) => (
    item.date_key === dateKey
      ? { ...item, generation_status: "ready", media }
      : item
  ));
  writeJournalDb(db);
  console.log(`[EchoVibe API][ImageModel][END] ${requestId} trigger=journal engine=${media.engine}`);
  sendJson(res, 200, {
    date_key: dateKey,
    request_id: requestId,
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
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    return JSON.parse(repairJson(cleaned));
  }
}

// 小模型（qwen-audio-turbo 等）输出较长 JSON 时偶发括号不配对/尾逗号，
// 触发不必要的本地降级；解析失败时先做一次轻量修复再试。
function repairJson(text) {
  let result = "";
  const stack = [];
  let inString = false;
  let escaped = false;

  for (const char of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      result += char;
      continue;
    }
    if (char === '"') {
      inString = true;
      result += char;
      continue;
    }
    if (char === "{" || char === "[") {
      stack.push(char === "{" ? "}" : "]");
      result += char;
      continue;
    }
    if (char === "}" || char === "]") {
      // 关闭符与栈顶不匹配时，先补齐缺失的关闭符（如数组少了 "]"）
      while (stack.length && stack[stack.length - 1] !== char) {
        result = result.replace(/,\s*$/, "");
        result += stack.pop();
      }
      if (stack.length) stack.pop();
      result += char;
      continue;
    }
    result += char;
  }
  if (inString) result += '"';
  while (stack.length) {
    result = result.replace(/,\s*$/, "");
    result += stack.pop();
  }
  // 去掉对象/数组末尾的尾逗号
  return result.replace(/,(\s*[}\]])/g, "$1");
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

// ---------------------------------------------------------------------------
// 情绪坐标系（emotional_profile）
// AI 通道由 SYSTEM_PROMPT 让模型直接对五维打分；下面两个函数只负责：
//   1. deriveEmotionalFromMetrics —— 本地降级时从声学特征近似换算五维。
//      v1 占位实现：系数为经验值，待用真实录音（猫叫/雨声/人群）标定后调整。
//   2. normalizeEmotionalProfile —— 校验模型返回，缺字段/越界时用换算值兜底。
// ---------------------------------------------------------------------------
function deriveEmotionalFromMetrics(metrics = {}, stateCode = "IDLE", semantic = {}) {
  const activity = clamp(metrics.activity ?? metrics.visualActivity ?? metrics.visualEnergy ?? metrics.energy, 0, 1, 0);
  const bass = clamp(metrics.bassIntensity, 0, 1, 0);
  const lowMid = clamp(metrics.lowMid, 0, 1, metrics.midPresence || 0);
  const mid = clamp(metrics.midPresence, 0, 1, 0);
  const midBand = clamp(metrics.mid, 0, 1, mid);
  const treble = clamp(metrics.trebleIntensity, 0, 1, 0);
  const rhythm = clamp(metrics.rhythmDensity, 0, 1, 0);
  const contrast = clamp(metrics.dynamicContrast, 0, 1, 0);
  const spectralFlux = clamp(metrics.spectralFlux, 0, 1, 0);
  const clarity = clamp(metrics.clarity, 0, 1, 0);
  const bandRichness = clamp(metrics.bandRichness, 0, 1, 0);
  const centroid = clamp(metrics.spectralCentroid, 0, 1, 0);
  const semanticWarmth = clamp(semantic.warmth, 0, 1, 0.5);
  const semanticSoftness = clamp(semantic.softness, 0, 1, 0.5);
  const semanticIntimacy = clamp(semantic.intimacy, 0, 1, 0.5);

  const warmth = clamp(
    0.35 * lowMid +
    0.2 * midBand +
    0.15 * bass -
    0.2 * treble -
    0.15 * centroid +
    semanticWarmth * 0.3,
    0, 1, 0.4
  );
  const energyDim = clamp(
    activity * 0.45 +
    rhythm * 0.35 +
    contrast * 0.2,
    0, 1, 0.2
  );
  const softness = clamp(
    0.55 * (1 - treble) +
    0.25 * (1 - contrast) +
    0.2 * semanticSoftness,
    0, 1, 0.6
  );
  const intimacy = clamp(
    0.6 * semanticIntimacy +
    0.25 * mid +
    0.15 * clarity,
    0, 1, 0.5
  );
  const density = clamp(
    0.4 * rhythm +
    0.25 * activity +
    0.2 * spectralFlux +
    0.15 * bandRichness,
    0, 1, 0.2
  );

  const dims = stateCode === "ALERT"
    ? { warmth: Math.min(warmth, 0.25), energy: Math.max(energyDim, 0.85), softness: Math.min(softness, 0.15), intimacy, density: Math.max(density, 0.6) }
    : { warmth, energy: energyDim, softness, intimacy, density };

  return { ...dims, mood_keywords: moodKeywordsFromDims(dims, stateCode) };
}

function moodKeywordsFromDims(dims, stateCode) {
  if (stateCode === "ALERT") return ["urgent", "sharp", "loud"];
  const words = [];
  if (dims.warmth > 0.6) words.push("warm");
  else if (dims.warmth < 0.35) words.push("cool");
  if (dims.energy > 0.6) words.push("lively");
  else if (dims.energy < 0.3) words.push("calm");
  if (dims.softness > 0.65) words.push("soft");
  else if (dims.softness < 0.35) words.push("sharp");
  if (dims.intimacy > 0.65) words.push("close");
  if (dims.density > 0.6) words.push("crowded");
  else if (dims.density < 0.25) words.push("sparse");
  const picked = words.slice(0, 4);
  return picked.length ? picked : ["ambient"];
}

const GENERIC_MOOD_WORDS = new Set([
  "null", "idle", "ambient", "calm", "soft", "cool", "warm", "sparse", "dense",
  "energetic", "lively", "sharp", "loud", "close", "crowded", "urgent",
  "quiet", "slow", "fast", "neutral", "fluid"
]);

function cleanMoodWordList(words = [], { allowGeneric = false, max = 3 } = {}) {
  const seen = new Set();
  const result = [];
  for (const raw of Array.isArray(words) ? words : []) {
    const word = String(raw || "")
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!word || word.length > 24) continue;
    const key = word.toLowerCase();
    if (!allowGeneric && GENERIC_MOOD_WORDS.has(key)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(word);
    if (result.length >= max) break;
  }
  return result;
}

function attentionForState(stateCode, emotional = {}) {
  if (stateCode === "ALERT") return "CRITICAL";
  const energy = clamp(emotional.energy, 0, 1, 0);
  const density = clamp(emotional.density, 0, 1, 0);
  if (energy > 0.65 || density > 0.72) return "HIGH";
  if (stateCode === "AMBIENT" || energy > 0.3 || density > 0.32) return "MEDIUM";
  return "LOW";
}

function runtimeStateToSchemaState(stateCode) {
  if (stateCode === "AMBIENT") return "ACTIVE";
  return stateCode || "IDLE";
}

function inferSoundIdentity(stateCode, soundProfile = {}, emotional = {}, source = {}) {
  if (source && typeof source === "object" && source.sound_label) {
    return {
      sound_label: String(source.sound_label).substring(0, 48),
      sound_category: String(source.sound_category || "ambient").substring(0, 32),
      confidence: clamp(source.confidence, 0, 1, 0.65)
    };
  }

  if (stateCode === "ALERT") {
    return { sound_label: "sharp alert sound", sound_category: "alert", confidence: 0.72 };
  }
  if (stateCode === "IDLE") {
    return { sound_label: "quiet room", sound_category: "ambient", confidence: 0.78 };
  }
  if (soundProfile.rhythm_density > 0.5) {
    return { sound_label: "rhythmic activity", sound_category: "activity", confidence: 0.62 };
  }
  if (soundProfile.mid_presence > 0.45 && emotional.intimacy > 0.55) {
    return { sound_label: "close soft sound", sound_category: "nearby", confidence: 0.58 };
  }
  return { sound_label: "environmental sound", sound_category: "ambient", confidence: 0.56 };
}

function temperatureFromWarmth(warmth) {
  if (warmth > 0.66) return "warm";
  if (warmth < 0.36) return "cool";
  return "neutral";
}

function visualWeightFor(emotional = {}, stateCode = "IDLE") {
  if (stateCode === "ALERT") return "sharp_urgent_bloom";
  if (emotional.softness > 0.72 && emotional.intimacy > 0.65) return "soft_center_glow";
  if (emotional.energy > 0.62) return "expanding_luminous_bloom";
  if (emotional.density < 0.25) return "quiet_negative_space";
  return "fluid_center_presence";
}

function shapeFamilyFor(emotional = {}, stateCode = "IDLE") {
  if (stateCode === "ALERT") return ["shard", "flare", "crack"];
  if (emotional.softness > 0.7 && emotional.intimacy > 0.62) return ["cocoon", "fold", "veil"];
  if (emotional.warmth > 0.62 && emotional.energy > 0.55) return ["bloom", "spark", "flow"];
  if (emotional.energy < 0.34 && emotional.softness > 0.58) return ["flow", "veil", "mist"];
  if (emotional.intimacy < 0.38) return ["drift", "ribbon", "mist"];
  return ["flow", "ribbon", "fold"];
}

function colorForEmotion(palette, emotional = {}, stateCode = "IDLE") {
  const fallback = stateCode === "ALERT"
    ? ["#FF3B30", "#FF7A18", "#FACC15", "#7F1D1D"]
    : (Array.isArray(palette) && palette.length >= 4 ? palette : ["#06B6D4", "#3B82F6", "#8B5CF6", "#10B981"]);

  if (stateCode === "IDLE") {
    return {
      temperature: "cool",
      primary_hex: "#4A5568",
      secondary_hex: "#718096",
      accent_hex: "#A7B0C2",
      palette: ["#4A5568", "#718096", "#A7B0C2", "#1E2229"]
    };
  }

  if (stateCode === "ALERT") {
    return {
      temperature: "hot",
      primary_hex: "#FF3B30",
      secondary_hex: fallback[1] || "#FF7A18",
      accent_hex: fallback[2] || "#FACC15",
      palette: fallback
    };
  }

  if (emotional.warmth > 0.7 && emotional.softness > 0.62) {
    return {
      temperature: "warm",
      primary_hex: "#F6B8A8",
      secondary_hex: "#FFD6B8",
      accent_hex: "#FFE8D6",
      palette: ["#F6B8A8", "#FFD6B8", "#FFE8D6", fallback[0] || "#8C6B63"]
    };
  }

  return {
    temperature: temperatureFromWarmth(emotional.warmth),
    primary_hex: fallback[0],
    secondary_hex: fallback[1],
    accent_hex: fallback[2] || fallback[0],
    palette: fallback
  };
}

function normalizeSoundProfile(profile = {}, localMetrics = {}, stateCode = "IDLE") {
  const src = typeof profile === "object" && profile !== null ? profile : {};
  const pick = (key, metricKey = key) => clamp(src[key] ?? localMetrics[metricKey], 0, 1, 0);
  return {
    energy: pick("energy"),
    loudness: pick("loudness"),
    activity: pick("activity"),
    visual_energy: pick("visual_energy", "visualEnergy"),
    brightness: pick("brightness"),
    bass_intensity: pick("bass_intensity", "bassIntensity"),
    low_mid: pick("low_mid", "lowMid"),
    mid: pick("mid"),
    mid_presence: pick("mid_presence", "midPresence"),
    treble_intensity: pick("treble_intensity", "trebleIntensity"),
    rhythm_density: pick("rhythm_density", "rhythmDensity"),
    rhythm_density_norm: pick("rhythm_density_norm", "rhythmDensityNorm"),
    dynamic_contrast: pick("dynamic_contrast", "dynamicContrast"),
    dynamic_contrast_norm: pick("dynamic_contrast_norm", "dynamicContrastNorm"),
    spectral_flux: pick("spectral_flux", "spectralFlux"),
    spectral_flux_norm: pick("spectral_flux_norm", "spectralFluxNorm"),
    onset_rate: pick("onset_rate", "onsetRate"),
    onset_rate_norm: pick("onset_rate_norm", "onsetRateNorm"),
    clarity: pick("clarity"),
    band_richness: pick("band_richness", "bandRichness"),
    spectral_centroid: pick("spectral_centroid", "spectralCentroid"),
    mood: String(src.mood || (stateCode === "ALERT" ? "urgent" : moodFromMetrics(localMetrics))).substring(0, 32)
  };
}

function normalizeEmotionalProfile(profile, stateCode, localMetrics = {}) {
  const src = typeof profile === "object" && profile !== null ? profile : {};
  const fallback = deriveEmotionalFromMetrics(localMetrics, stateCode, src);
  const keywords = Array.isArray(src.mood_keywords)
    ? src.mood_keywords.map((w) => String(w).substring(0, 24)).filter(Boolean).slice(0, 4)
    : [];
  const displayWords = cleanMoodWordList(src.display_mood_words, { max: 3 });
  return {
    warmth: fallback.warmth,
    energy: fallback.energy,
    softness: fallback.softness,
    intimacy: fallback.intimacy,
    density: fallback.density,
    mood_keywords: keywords,
    display_mood_words: displayWords
  };
}

function buildVisualProfile({ stateCode, soundProfile, emotionalProfile, sourceVisual = {}, localMetrics = {} }) {
  const nestedColor = sourceVisual.color || {};
  const sourcePalette = nestedColor.palette || sourceVisual.palette || paletteFromMetrics(localMetrics);
  const color = {
    ...colorForEmotion(sourcePalette, emotionalProfile, stateCode),
    ...nestedColor
  };
  const palette = Array.isArray(color.palette) && color.palette.length >= 4
    ? color.palette.slice(0, 4)
    : [color.primary_hex, color.secondary_hex, color.accent_hex || "#EC4899", "#7C3AED"];
  color.palette = palette;
  color.primary_hex = color.primary_hex || palette[0];
  color.secondary_hex = color.secondary_hex || palette[1];
  color.accent_hex = color.accent_hex || palette[2];

  const vividness = Math.max(
    soundProfile.energy,
    soundProfile.rhythm_density,
    soundProfile.dynamic_contrast,
    clamp(localMetrics.maxVol, 0, 36, 0) / 36
  );
  const defaultBlur = stateCode === "ALERT" ? 26 : stateCode === "IDLE" ? 70 : Math.round(64 - Math.min(1, vividness) * 28);
  const defaultSpeed = stateCode === "ALERT" ? 4.6 : stateCode === "IDLE" ? 0.45 : 0.55 + emotionalProfile.energy * 2.2;
  const defaultPulse = stateCode === "ALERT" ? 1 : Math.min(1, 0.1 + emotionalProfile.energy * 0.75);
  const family = Array.isArray(sourceVisual.shape?.shape_family) && sourceVisual.shape.shape_family.length
    ? sourceVisual.shape.shape_family.slice(0, 4)
    : shapeFamilyFor(emotionalProfile, stateCode);
  const seed = Number.isFinite(Number(sourceVisual.shape?.random_seed))
    ? Number(sourceVisual.shape.random_seed)
    : Math.floor(10000 + Math.random() * 89999);

  const material = {
    style_id: sourceVisual.material?.style_id || "soft_warm_glow",
    transparency: clamp(sourceVisual.material?.transparency, 0, 1, 0.88),
    blur_radius: clamp(sourceVisual.material?.blur_radius ?? sourceVisual.blur_radius_px, 20, 80, defaultBlur),
    texture: sourceVisual.material?.texture || (emotionalProfile.softness > 0.62 ? "soft_translucent_silk" : "crisp_liquid_glass"),
    edge_quality: sourceVisual.material?.edge_quality || (emotionalProfile.softness > 0.62 ? "rounded_soft" : "sharp_luminous"),
    surface: sourceVisual.material?.surface || "liquid_glass_diffusion"
  };

  const shape = {
    shape_family: family,
    shape_complexity: clamp(sourceVisual.shape?.shape_complexity ?? sourceVisual.shape_complexity, 0, 1, 0.2 + emotionalProfile.density * 0.45 + (1 - emotionalProfile.softness) * 0.25),
    symmetry: clamp(sourceVisual.shape?.symmetry, 0, 1, emotionalProfile.softness * 0.45 + emotionalProfile.intimacy * 0.25),
    center_of_mass: sourceVisual.shape?.center_of_mass || (emotionalProfile.intimacy > 0.52 ? "center" : "distributed"),
    expansion_level: clamp(sourceVisual.shape?.expansion_level, 0, 1, stateCode === "ALERT" ? 0.88 : 0.16 + emotionalProfile.energy * 0.54 + (1 - emotionalProfile.intimacy) * 0.18),
    random_seed: seed
  };

  const motion = {
    speed: clamp(sourceVisual.motion?.speed ?? sourceVisual.animation_speed_multiplier, 0.05, 5, defaultSpeed),
    movement: sourceVisual.motion?.movement || (stateCode === "ALERT" ? "rapid_warning_pulse" : emotionalProfile.energy < 0.34 ? "slow_gentle_pulse" : "breathing_flow"),
    flow_direction: sourceVisual.motion?.flow_direction || (emotionalProfile.intimacy > 0.55 ? "inward_outward" : "upward_drift"),
    pulse_intensity: clamp(sourceVisual.motion?.pulse_intensity ?? sourceVisual.pulse_intensity, 0, 1, defaultPulse)
  };

  const particles = {
    density: clamp(sourceVisual.particles?.density, 0, 1, Math.max(0.08, emotionalProfile.density)),
    size: sourceVisual.particles?.size || (emotionalProfile.softness > 0.58 ? "small" : "fine_shards"),
    brightness: clamp(sourceVisual.particles?.brightness, 0, 1, 0.22 + emotionalProfile.energy * 0.4 + emotionalProfile.warmth * 0.12),
    movement: sourceVisual.particles?.movement || (emotionalProfile.energy > 0.55 ? "lively_float" : "slow_float")
  };

  const composition = {
    layout: sourceVisual.composition?.layout || (emotionalProfile.intimacy > 0.55 ? "center_focused" : "spacious_field"),
    space: sourceVisual.composition?.space || (emotionalProfile.intimacy > 0.55 ? "intimate" : "open"),
    visual_weight: sourceVisual.composition?.visual_weight || visualWeightFor(emotionalProfile, stateCode)
  };

  return {
    color,
    material,
    shape,
    motion,
    particles,
    composition,
    primary_hex: color.primary_hex,
    secondary_hex: color.secondary_hex,
    palette,
    blur_radius_px: material.blur_radius,
    animation_speed_multiplier: motion.speed,
    pulse_intensity: motion.pulse_intensity,
    shape_complexity: shape.shape_complexity
  };
}

function levelText(value, high = "high", mid = "medium", low = "low") {
  if (value >= 0.78) return `extremely ${high}`;
  if (value >= 0.62) return `very ${high}`;
  if (value >= 0.38) return mid;
  return low;
}

function buildVisualPrompt(payload) {
  const identity = payload.sound_identity || {};
  const emotional = payload.emotional_profile || {};
  const visual = payload.visual_profile || {};
  const color = visual.color || {};
  const shape = visual.shape || {};
  const material = visual.material || {};
  const particles = visual.particles || {};
  const generation = payload.generation || {};

  const warmthStr = `${emotional.warmth ?? 0.5} (level: ${levelText(emotional.warmth, "high/warm", "neutral", "low/cool")})`;
  const energyStr = `${emotional.energy ?? 0.5} (level: ${levelText(emotional.energy, "high", "moderate", "low")})`;
  const softnessStr = `${emotional.softness ?? 0.5} (level: ${levelText(emotional.softness, "soft", "medium", "sharp")})`;
  const intimacyStr = `${emotional.intimacy ?? 0.5} (level: ${levelText(emotional.intimacy, "close", "near", "open")})`;
  const densityStr = `${emotional.density ?? 0.5} (level: ${levelText(emotional.density, "dense", "medium", "sparse")})`;

  const paletteStr = `Use color palette: ${visual.palette?.join(", ") || "#4A5568, #718096, #A7B0C2"}. Primary color: ${visual.primary_hex || "#4A5568"} (${color.temperature || "neutral"}).`;

  let shapeBehavior = `abstract shape family: ${shape.shape_family?.join(" and ") || "flowing curves"}.`;
  if ((emotional.energy ?? 0.5) > 0.6) {
    shapeBehavior += " Larger expansion, stronger directional movement, more dynamic layers.";
  } else {
    shapeBehavior += " Slow expansion, gentle curves, relaxed structure.";
  }
  if ((emotional.intimacy ?? 0.5) > 0.6) {
    shapeBehavior += " Compact center-focused structure.";
  } else {
    shapeBehavior += " Larger spatial expansion.";
  }
  if ((emotional.softness ?? 0.5) > 0.6) {
    shapeBehavior += " Rounded flowing membranes.";
  } else {
    shapeBehavior += " Sharper edges and stronger contrast.";
  }

  const motionStr = `Movement style: ${visual.motion?.movement || "slow_gentle_pulse"}, direction: ${visual.motion?.flow_direction || "inward_outward"}, speed factor: ${visual.motion?.speed || 1.0}, pulse intensity: ${visual.motion?.pulse_intensity || 0.1}`;

  const particleDensityStr = `Particle density level: ${particles.density ?? 0.1} (${(particles.density ?? 0.1) < 0.3 ? "low" : (particles.density ?? 0.1) > 0.65 ? "high" : "medium"}), size: ${particles.size || "small"}, brightness: ${particles.brightness ?? 0.2}, movement: ${particles.movement || "slow_float"}`;

  const compositionStr = `Layout: ${visual.composition?.layout || "center_focused"}, space: ${visual.composition?.space || "intimate"}, visual weight: ${visual.composition?.visual_weight || "soft_center_glow"}`;

  const seedStr = `${shape.random_seed || 48372}`;

  return `Create a single abstract emotional form generated from sound emotion.

The image is NOT an illustration, NOT a background, NOT a landscape,
and NOT a decorative abstract artwork.

The main subject must be one unique organic emotional shape,
like a living visual manifestation of sound feeling.

The shape should feel as if an invisible emotion has become physically visible.

---

Visual style:

Translucent Ethereal Soft Glow.

Use:
- highly transparent layered membranes
- delicate glass-like sheets
- soft luminous diffusion
- glowing inner light
- subtle floating particles
- elegant organic curves
- deep atmospheric background

The material should feel like:
light passing through silk,
liquid glass,
morning mist,
transparent petals,
soft energy layers.

---

Shape generation:

Generate a completely abstract non-object form.

Do NOT create:
- sphere
- orb
- bubble
- icon
- flower illustration
- animal
- object
- symbol

The silhouette should be unique and unpredictable.

Use:
- flowing asymmetric curves
- layered translucent structures
- organic growth patterns
- emotional tension
- spatial depth

The form should have:
a clear center of emotional energy,
multiple transparent layers,
a recognizable silhouette,
and a feeling of movement frozen in time.

---

Emotion parameters:

Warmth:
${warmthStr}

Energy:
${energyStr}

Softness:
${softnessStr}

Intimacy:
${intimacyStr}

Density:
${densityStr}


Translate these emotions into:

Color:
${paletteStr}

Shape tension:
${shapeBehavior}

Movement:
${motionStr}

Particle density:
${particleDensityStr}

Composition:
${compositionStr}

---

Shape behavior examples:

Low energy:
slow expansion, gentle curves, relaxed structure.

High energy:
larger expansion, stronger directional movement, more dynamic layers.

High intimacy:
compact center-focused structure.

High openness:
larger spatial expansion.

High softness:
rounded flowing membranes.

Low softness:
sharper edges and stronger contrast.

---

Variation:

Generate a new unique silhouette.

Random seed:
${seedStr}

Do not repeat previous shapes.

Maintain the same visual identity but create a different emotional organism.

---

Output:

A premium abstract emotional visualization of sound,
where the viewer can feel the emotion of the sound without knowing the source`;
}

function num(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function buildInstructionSetFromAudioJson(audioJson = {}) {
  const sound = audioJson.sound_profile || {};
  const emotion = audioJson.emotional_profile || {};
  const visual = audioJson.visual_profile || {};
  const visualShape = visual.shape || {};

  const soundEnergy = num(sound.energy, 0.35);
  const loudness = num(sound.loudness, soundEnergy);
  const activity = num(sound.activity, sound.visual_energy ?? soundEnergy);
  const visualActivity = num(sound.visual_energy ?? sound.visualEnergy, activity);
  const brightness = num(sound.brightness, 0.35);
  const bassIntensity = num(sound.bass_intensity ?? sound.bassIntensity, 0.25);
  const midPresence = num(sound.mid_presence ?? sound.midPresence, 0.35);
  const trebleIntensity = num(sound.treble_intensity ?? sound.trebleIntensity, 0.35);
  const rhythmDensity = num(sound.rhythm_density ?? sound.rhythmDensity, 0.25);
  const rhythmDensityNorm = num(sound.rhythm_density_norm ?? sound.rhythmDensityNorm, rhythmDensity);
  const dynamicContrast = num(sound.dynamic_contrast ?? sound.dynamicContrast, 0.25);
  const spectralFlux = num(sound.spectral_flux ?? sound.spectralFlux, 0);
  const spectralFluxNorm = num(sound.spectral_flux_norm ?? sound.spectralFluxNorm, spectralFlux);
  const onsetRateNorm = num(sound.onset_rate_norm ?? sound.onsetRateNorm, 0);
  const warmth = num(emotion.warmth, 0.45);
  const emotionalEnergy = num(emotion.energy, soundEnergy);
  const softness = num(emotion.softness, 0.55);
  const intimacy = num(emotion.intimacy, 0.5);
  const density = num(emotion.density, 0.35);
  const shapeComplexity = num(visual.shape_complexity ?? visualShape.shape_complexity, density);
  const moodKeywords = Array.isArray(emotion.mood_keywords)
    ? emotion.mood_keywords.map((word) => String(word).trim()).filter(Boolean).slice(0, 4)
    : [];
  const displayMoodWords = Array.isArray(emotion.display_mood_words)
    ? emotion.display_mood_words.map((word) => String(word).trim()).filter(Boolean).slice(0, 3)
    : [];

  const acousticRhythmScore = Math.max(
    rhythmDensity,
    rhythmDensity * 0.58 + rhythmDensityNorm * 0.22 + dynamicContrast * 0.2,
    spectralFlux * 0.72 + spectralFluxNorm * 0.18 + dynamicContrast * 0.1,
    onsetRateNorm > 0.62 && (rhythmDensity > 0.22 || spectralFlux > 0.12 || dynamicContrast > 0.2)
      ? onsetRateNorm * 0.72 + rhythmDensity * 0.28
      : 0
  );
  const semanticTempoText = [
    ...moodKeywords,
    ...displayMoodWords,
    sound.mood,
    sound.description,
    audioJson.vibe_prompt
  ].filter(Boolean).join(" ").toLowerCase();
  const fastTempoMatches = semanticTempoText.match(/\b(pulse|pulsing|beat|beats|rhythm|rhythmic|groove|dance|club|drum|drums|percussive|surge|rush|charge|drive|driving|throb|throbbing|thrum|neon|digital|electric|spark|burst|ascent|upbeat|kinetic)\b/g) || [];
  const slowTempoMatches = semanticTempoText.match(/\b(hush|whisper|drift|drifting|velvet|lull|float|floating|haze|decay|still|sleepy|gentle|slow|breath|breathing|ambient|sparse)\b/g) || [];
  const hasFastSemanticCue = fastTempoMatches.length > 0;
  const hasSlowSemanticCue = slowTempoMatches.length > 0;
  const semanticFastConfidence = clamp(fastTempoMatches.length / 3, 0, 1, 0);
  const semanticTempoScore = hasFastSemanticCue
    ? clamp(
        0.32
          + semanticFastConfidence * 0.16
          + (emotionalEnergy >= 0.48 ? 0.06 : 0)
          + (soundEnergy >= 0.62 ? 0.05 : 0)
          + (density >= 0.34 ? 0.04 : 0)
          - (hasSlowSemanticCue && emotionalEnergy < 0.52 ? 0.08 : 0),
        0,
        0.62,
        0
      )
    : 0;
  const rhythmInfluence = Math.max(acousticRhythmScore, semanticTempoScore);
  const isSemanticFast = hasFastSemanticCue && (
    semanticTempoScore >= 0.45 ||
    (semanticTempoScore >= 0.38 && emotionalEnergy >= 0.52) ||
    acousticRhythmScore >= 0.38
  );
  const isSlowRhythm = rhythmInfluence < 0.22 && rhythmDensity < 0.2 && dynamicContrast < 0.26 && !isSemanticFast;
  const isModerateRhythm = !isSlowRhythm && rhythmInfluence < 0.45;
  const isHighRhythm = rhythmInfluence >= 0.45 || rhythmDensity > 0.42 || acousticRhythmScore >= 0.45 || isSemanticFast || (onsetRateNorm > 0.7 && rhythmDensity > 0.24);
  const isFastEnergetic = isHighRhythm && (visualActivity > 0.42 || emotionalEnergy > 0.5 || soundEnergy > 0.55);
  const isFastHot = isFastEnergetic && warmth > 0.6;
  const isSharp = trebleIntensity > 0.7 && softness < 0.5;
  const isSoftIntimate = softness > 0.75 && intimacy > 0.7;
  const isAiry = brightness > 0.65 && bassIntensity < 0.35 && density < 0.5;
  const isQuietLowEnergy = soundEnergy < 0.28 && isSlowRhythm;
  const isSlowSmooth = isSlowRhythm && (softness > 0.58 || density < 0.28);

  let colorInstruction;
  if (isFastHot || warmth > 0.7) {
    colorInstruction = isFastHot
      ? "Use fiery warm colors: coral red, orange, amber, peach and glowing gold. Avoid blue-dominant cold colors."
      : "Use soft low-saturation warm colors: muted amber, peach, rose-gold and cream highlights. Avoid hot pink, magenta, neon coral and aggressive red.";
  } else if (isFastEnergetic) {
    colorInstruction = "Use vivid high-saturation energetic colors with strong warm accents: magenta, electric coral, amber, hot pink, violet and bright cyan highlights. Avoid muted, sleepy or restrained palettes.";
  } else if (isModerateRhythm) {
    colorInstruction = "Use balanced boundary-tempo colors: keep a cool cyan or blue base, but add visible warm amber, coral, rose-gold or violet accents. Do not make the whole image cold blue, and do not push it into full hot-pink party saturation.";
  } else if (isSlowSmooth && warmth < 0.42) {
    colorInstruction = "Use cool low-saturation slow-rhythm colors: deep blue, cyan, silver white, cold violet and misty blue highlights. Avoid hot pink, magenta, coral red, orange dominance and party-like saturation.";
  } else if (isSlowSmooth) {
    colorInstruction = "Use restrained low-saturation slow-rhythm colors: pale cyan, soft blue, muted lavender, gentle amber and silver highlights. Avoid hot pink, magenta, neon coral and high-energy saturation.";
  } else if (warmth >= 0.4) {
    colorInstruction = "Use balanced warm-cool colors: creamy gold, soft amber, pale cyan, aqua green and light blue accents.";
  } else {
    colorInstruction = "Use cool colors: deep blue, cyan, silver white, cold violet and misty blue highlights.";
  }

  let motionInstruction;
  if (isFastEnergetic) {
    motionInstruction = "Fast-paced, rhythmic, outward-moving, visibly pulsing, with energetic directional flow.";
  } else if (isAiry) {
    motionInstruction = "Light, upward, floating, gently rising.";
  } else if (isQuietLowEnergy || isSlowSmooth) {
    motionInstruction = "Slow-rhythm, smooth and unhurried, with a long breathing pulse. It may be loud, but it must not look fast or percussive.";
  } else if (isModerateRhythm) {
    motionInstruction = "Boundary tempo: moderately pulsing in broad waves, with visible rhythm and directional lift, but no explosive burst.";
  } else {
    motionInstruction = "Slow to moderate, breathing-like, flowing with a clear emotional pulse.";
  }

  let shapeInstruction;
  if (isFastEnergetic) {
    shapeInstruction = "Use expanding translucent ribbons, blooming folds, rhythmic arcs and dynamic outward growth. The silhouette should feel like energy bursting open.";
  } else if (isSoftIntimate) {
    shapeInstruction = "Use folded translucent membranes, cocoon-like soft layers and small center-focused flowing veils.";
  } else if (isAiry) {
    shapeInstruction = "Use thin upward arcs, airy translucent ribbons, leaf-like membranes and floating light trails.";
  } else if (isQuietLowEnergy || isSlowSmooth) {
    shapeInstruction = "Use long slow drifting veils, broad relaxed curves and low-tension translucent layers. Avoid repeated rhythmic arcs, burst shapes, spikes and explosive outward growth.";
  } else if (isModerateRhythm) {
    shapeInstruction = "Use broad wave-like folds, gentle repeated curves, medium expansion and a clearer directional silhouette. The rhythm should be visible as smooth spacing, not sharp pulses.";
  } else if (shapeComplexity > 0.62 || density > 0.62) {
    shapeInstruction = "Use layered translucent structures, interwoven folds, complex flowing ribbons and a distinctive non-spherical silhouette.";
  } else {
    shapeInstruction = "Use a clear abstract non-spherical silhouette with flowing translucent membranes and gentle organic variation.";
  }

  let edgeInstruction;
  if (isSharp) {
    edgeInstruction = "Use brighter edges, sharper luminous accents, thin filaments and high-frequency highlights.";
  } else if (softness > 0.68) {
    edgeInstruction = "Use soft rounded edges, silky translucent membranes and diffused contours.";
  } else {
    edgeInstruction = "Use balanced luminous edges with some crisp highlights and some soft diffusion.";
  }

  let compositionInstruction;
  if (intimacy > 0.7 || isSoftIntimate) {
    compositionInstruction = "Compact, intimate, center-focused, gathered close to the emotional core.";
  } else if (intimacy < 0.38 || isFastEnergetic) {
    compositionInstruction = "Open, expansive, outward-spreading, filling more of the surrounding space.";
  } else if (isAiry) {
    compositionInstruction = "Open, breathable, upward-oriented, with more space around the form.";
  } else {
    compositionInstruction = "Centered but spacious, with a clear main form and controlled surrounding negative space.";
  }

  let particleInstruction;
  if (density > 0.65 || isFastEnergetic) {
    particleInstruction = "Use many luminous particles, rhythmic spark points and dense floating light fragments.";
  } else if (isSoftIntimate) {
    particleInstruction = "Use sparse delicate particles and minimal floating light dust.";
  } else if (isAiry) {
    particleInstruction = "Use small bright particles drifting upward.";
  } else if (isQuietLowEnergy || isSlowSmooth) {
    particleInstruction = "Use very few particles, soft and distant, with no spark bursts or rhythmic glitter clusters.";
  } else if (isModerateRhythm) {
    particleInstruction = "Use a medium amount of particles with a subtle rhythmic trail. Avoid both empty slow-song sparseness and dense party-like spark bursts.";
  } else {
    particleInstruction = "Use a moderate amount of delicate floating particles that follow the shape rhythm.";
  }

  let massInstruction;
  if (bassIntensity > 0.62) {
    massInstruction = "Use a heavier lower body, thicker lower membranes and a grounded visual weight near the bottom.";
  } else if (bassIntensity < 0.28 || isAiry) {
    massInstruction = "Use light upper extensions and minimal lower weight.";
  } else if (isSoftIntimate) {
    massInstruction = "Use a small coherent center with soft surrounding folds.";
  } else {
    massInstruction = "Use a strong central core with controlled outward extensions.";
  }

  const hardConstraints = [];
  if (isFastEnergetic) {
    hardConstraints.push(`This sound is fast-paced, rhythmic and high-energy.

The image must not look calm, muted, sleepy, still, low-energy or meditative.

Increase:
color intensity,
high saturation,
bright glow,
outward expansion,
rhythmic repeated arcs,
dense particles,
bright sparks,
dynamic tension.

Avoid:
muted palette,
slow floating ribbons,
quiet minimal composition,
soft sleepy atmosphere.`);
  } else if (isModerateRhythm) {
    hardConstraints.push(`This sound sits on the slow/fast boundary.

The image must not collapse into a cold slow-song palette.

Use:
medium saturation,
a cool base with clear warm accents,
visible but smooth rhythmic spacing,
moderate expansion,
some particles,
balanced shape tension.

Avoid:
all-blue cold restraint,
full hot-pink party saturation,
almost-still sleepy motion,
explosive fast-song bursts.`);
  } else if (isSlowSmooth) {
    hardConstraints.push(`This sound has low rhythm density and slow temporal movement.

Rhythm must override loudness for the image:
even if the sound energy is high, the visual tempo must stay slow.

The image must use:
low to medium saturation,
cool or restrained colors,
long smooth curves,
broad slow waves,
soft breathing motion,
sparse particles,
relaxed shape tension.

Avoid:
hot pink,
magenta dominance,
neon coral,
fast repeated arcs,
explosive outward bursts,
dense spark particles,
party-like energy.`);
  }
  if (isSharp) {
    hardConstraints.push(`This sound is sharp, bright and piercing.

The form must include:
thin luminous filaments,
sharper edge accents,
higher contrast,
brighter highlights,
tighter energetic lines,
visible tension.

Avoid overly soft rounded sleepy shapes.`);
  }
  if (isSoftIntimate) {
    hardConstraints.push(`This sound feels soft, close and intimate.

The form must be:
center-focused,
compact,
warm,
rounded,
silky,
slow,
gentle.

Use fewer particles and more soft translucent folds.
Avoid aggressive expansion or sharp edges.`);
  }

  return {
    values: {
      soundEnergy,
      loudness,
      activity,
      visualActivity,
      brightness,
      bassIntensity,
      midPresence,
      trebleIntensity,
      rhythmDensity,
      rhythmDensityNorm,
      dynamicContrast,
      spectralFlux,
      spectralFluxNorm,
      onsetRateNorm,
      acousticRhythmScore,
      semanticTempoScore,
      rhythmInfluence,
      displayMoodWords,
      fastTempoMatches,
      slowTempoMatches,
      warmth,
      emotionalEnergy,
      softness,
      intimacy,
      density,
      moodKeywords
    },
    instructions: {
      colorInstruction,
      motionInstruction,
      shapeInstruction,
      edgeInstruction,
      compositionInstruction,
      particleInstruction,
      massInstruction,
      hardConstraints
    },
    flags: { isFastEnergetic, isFastHot, isSemanticFast, isSharp, isSoftIntimate, isAiry, isQuietLowEnergy, isSlowRhythm, isModerateRhythm, isHighRhythm, isSlowSmooth }
  };
}

function buildAudioDrivenImagePrompt(audioJson = {}) {
  const { values, instructions, flags } = buildInstructionSetFromAudioJson(audioJson);
  const mood = values.moodKeywords.length ? values.moodKeywords.join(", ") : "none";
  const displayMood = values.displayMoodWords.length ? values.displayMoodWords.join(", ") : "none";
  const extraConstraints = instructions.hardConstraints.length
    ? `\n\nHard audio-emotion constraints:\n\n${instructions.hardConstraints.join("\n\n")}`
    : "";

  return `Create one abstract emotional form generated from an audio signal.

Use the reference image only as the visual style reference.

Keep the same visual family:
translucent ethereal glow,
soft luminous diffusion,
layered transparent membranes,
delicate floating particles,
dark atmospheric background,
organic abstract emotional form,
premium and refined.

The image must represent how the sound feels emotionally,
not what the sound source looks like.

Do not create:
literal objects,
animals,
people,
icons,
text,
UI,
sphere,
orb,
bubble as the main subject,
real-world scenery.

The main subject must be one clear abstract emotional form.
It must be non-spherical.
It must have a unique silhouette.
It should look like emotion becoming visible.

Audio emotion parameters:

Sound energy: ${values.soundEnergy.toFixed(3)}
Loudness: ${values.loudness.toFixed(3)}
Activity: ${values.activity.toFixed(3)}
Visual activity: ${values.visualActivity.toFixed(3)}
Brightness: ${values.brightness.toFixed(3)}
Bass intensity: ${values.bassIntensity.toFixed(3)}
Mid presence: ${values.midPresence.toFixed(3)}
Treble intensity: ${values.trebleIntensity.toFixed(3)}
Rhythm density: ${values.rhythmDensity.toFixed(3)}
Rhythm density normalized: ${values.rhythmDensityNorm.toFixed(3)}
Acoustic rhythm score: ${values.acousticRhythmScore.toFixed(3)}
Semantic tempo score from model words: ${values.semanticTempoScore.toFixed(3)}
Rhythm influence used for visual tempo: ${values.rhythmInfluence.toFixed(3)}
Dynamic contrast: ${values.dynamicContrast.toFixed(3)}
Spectral flux: ${values.spectralFlux.toFixed(3)}
Spectral flux normalized: ${values.spectralFluxNorm.toFixed(3)}
Onset rate normalized: ${values.onsetRateNorm.toFixed(3)}

Emotional warmth: ${values.warmth.toFixed(3)}
Emotional energy: ${values.emotionalEnergy.toFixed(3)}
Softness: ${values.softness.toFixed(3)}
Intimacy: ${values.intimacy.toFixed(3)}
Density: ${values.density.toFixed(3)}
Mood keywords: ${mood}
Display mood words: ${displayMood}

Visual translation:

Color:
${instructions.colorInstruction}

Motion:
${instructions.motionInstruction}

Shape:
${instructions.shapeInstruction}

Edge quality:
${instructions.edgeInstruction}

Composition:
${instructions.compositionInstruction}

Particle behavior:
${instructions.particleInstruction}

Mass distribution:
${instructions.massInstruction}

The final image must strongly match these audio-emotion parameters.
Visual tempo combines acoustic rhythm density with model-detected movement words.
Slow/fast boundary: below 0.22 is slow, 0.22-0.45 is boundary tempo, 0.45 and above is fast.
If the sound is loud but both acoustic rhythm and model movement words are low, keep the image slow, restrained and smooth instead of energetic.
If acoustic rhythm is low but model words indicate pulse, surge, throb, rhythmic charge or similar movement, use boundary or fast visual energy instead of cold slow-song restraint.
If the sound is energetic because it is truly rhythmic, the form must feel energetic.
If the sound is warm, the palette must be warm.
If the sound is sharp, the edges must become sharper and more filament-like.
If the sound is soft, the form must become rounded, translucent and silky.
If the sound is dense, the particles and layers must increase.

Generate a new unique variation while preserving the same style identity.${extraConstraints}

Runtime classification flags:
fast_energetic=${flags.isFastEnergetic}, semantic_fast=${flags.isSemanticFast}, high_rhythm=${flags.isHighRhythm}, moderate_rhythm=${flags.isModerateRhythm}, slow_rhythm=${flags.isSlowRhythm}, slow_smooth=${flags.isSlowSmooth}, fast_hot=${flags.isFastHot}, sharp=${flags.isSharp}, soft_intimate=${flags.isSoftIntimate}, airy=${flags.isAiry}, quiet_low_energy=${flags.isQuietLowEnergy}.`;
}

function normalizeFullAnalysis(input = {}, localMetrics = {}, provider = "LOCAL") {
  const rootState = input.state_code || (input.state?.state_code === "ACTIVE" ? "AMBIENT" : input.state?.state_code) || "IDLE";
  const stateCode = ["IDLE", "AMBIENT", "ALERT"].includes(rootState) ? rootState : "AMBIENT";
  const soundProfile = normalizeSoundProfile(input.sound_profile, localMetrics, stateCode);
  const emotionalProfile = normalizeEmotionalProfile(input.emotional_profile, stateCode, localMetrics);
  const visualProfile = buildVisualProfile({
    stateCode,
    soundProfile,
    emotionalProfile,
    sourceVisual: input.visual_profile || {},
    localMetrics
  });
  const journalCard = normalizeJournalCard(input.journal_card || input.journal);
  const shouldRecord = input.journal?.should_record ?? input.journal_metadata?.should_record ?? stateCode !== "IDLE";
  const soundIdentity = inferSoundIdentity(stateCode, soundProfile, emotionalProfile, input.sound_identity);
  const generation = {
    style_lock: "soft_warm_glow",
    variation_mode: "controlled_random",
    avoid: ["sphere", "orb", "literal_object", "animal_shape", "text", "icon"],
    ...(typeof input.generation === "object" && input.generation !== null ? input.generation : {})
  };
  const output = {
    ...input,
    timestamp: Number(input.timestamp || Math.floor(Date.now() / 1000)),
    sound_identity: soundIdentity,
    state: {
      state_code: runtimeStateToSchemaState(stateCode),
      attention_level: input.state?.attention_level || attentionForState(stateCode, emotionalProfile)
    },
    state_code: stateCode,
    sound_profile: soundProfile,
    emotional_profile: emotionalProfile,
    visual_profile: visualProfile,
    haptic_profile: input.haptic_profile || { pattern_id: "P_NONE", amplitude: 0, interval_ms: 0 },
    journal_card: journalCard,
    journal: {
      should_record: Boolean(shouldRecord),
      title: journalCard?.title || null,
      description: journalCard?.description || null
    },
    journal_metadata: {
      should_record: Boolean(shouldRecord),
      vibe_prompt: input.journal_metadata?.vibe_prompt || "null"
    },
    generation,
    _provider: input._provider || provider
  };
  output.generation.visual_prompt = generation.visual_prompt || buildVisualPrompt(output);
  if (!output.journal_metadata.vibe_prompt || output.journal_metadata.vibe_prompt === "null") {
    output.journal_metadata.vibe_prompt = stateCode === "IDLE" ? "null" : output.generation.visual_prompt;
  }
  return output;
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
  } else if (maxVol >= 2.4 || avgVol >= 1.1 || burstVol >= 1.25 || vividness >= 0.075) {
    state = "AMBIENT";
    visual = {
      primary_hex: palette[0],
      secondary_hex: palette[1],
      palette,
      blur_radius_px: Math.round(68 - Math.min(1, vividness) * 38),
      animation_speed_multiplier: 1.05 + Math.min(1, vividness) * 3.4,
      pulse_intensity: Math.min(1, 0.34 + vividness * 1.05),
      shape_complexity: Math.min(1, 0.38 + brightness * 0.46 + rhythmDensity * 0.5)
    };
    haptic = {
      pattern_id: rhythmDensity > 0.45 ? "P_HEARTBEAT" : "P_WAVE",
      amplitude: Math.min(220, Math.round(avgVol * 4 + energy * 140 + 35)),
      interval_ms: Math.round(Math.max(280, 900 - rhythmDensity * 420))
    };
    vibePrompt = `A ${moodFromMetrics(localMetrics)} acoustic scene rendered as responsive liquid color. [${reason}]`;
  }

  const localEmotion = deriveEmotionalFromMetrics(localMetrics, state);
  if (state === "AMBIENT" && localEmotion.softness > 0.72 && localEmotion.intimacy > 0.62) {
    haptic = {
      pattern_id: "P_TAP",
      amplitude: Math.max(30, Math.min(80, Math.round(30 + localEmotion.warmth * 50))),
      interval_ms: Math.round(900 + localEmotion.softness * 600)
    };
  }

  const base = {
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
    emotional_profile: localEmotion,
    journal_card: state === "ALERT" ? {
      title: "Sharp Warning Pulse",
      description: "A sudden sharp presence pushes through the room with urgent heat."
    } : null,
    journal_metadata: {
      should_record: state !== "IDLE",
      vibe_prompt: vibePrompt
    },
    _provider: "LOCAL"
  };
  return normalizeFullAnalysis(base, localMetrics, "LOCAL");
}

function validateGeminiResult(data, localMetrics = {}) {
  data = normalizeFullAnalysis(data, localMetrics, AI_PROVIDER);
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
  data.haptic_profile.interval_ms = Math.round(clamp(data.haptic_profile.interval_ms, 0, 3000, 0));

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

  data.emotional_profile = normalizeEmotionalProfile(data.emotional_profile, data.state_code, localMetrics);
  data.journal_card = normalizeJournalCard(data.journal_card);

  if (!data.timestamp) {
    data.timestamp = Math.floor(Date.now() / 1000);
  }

  return data;
}

function normalizeJournalCard(card) {
  if (typeof card !== "object" || card === null) return null;
  const title = card.title && card.title !== "null" ? String(card.title).substring(0, 60) : null;
  const description = card.description && card.description !== "null" ? String(card.description).substring(0, 240) : null;
  if (!title && !description) return null;
  return { title, description };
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

function buildImmersiveImagePrompt(prompt) {
  return [
    String(prompt || "").trim(),
    "Style reference lock: match the provided reference image family conceptually: translucent glow, soft luminous diffusion, layered transparent membrane sheets, abstract growth, dark background, fine particles, premium refined emotional form.",
    "Full-bleed immersive vertical image, edge-to-edge composition, fills the entire screen.",
    "No ellipse boundary, no circular ring, no frame, no border, no rounded rectangle, no card, no panel, no UI chrome, no container outline, no text.",
    "The abstract sound form must dissolve naturally into the background with no visible enclosing shape."
  ].filter(Boolean).join(" ");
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

async function generateWithNanoBanana(prompt) {
  const apiKey = getNanoBananaApiKey();
  if (!apiKey) {
    throw new Error("NANOBANANA_API_KEY is not configured on the server");
  }

  const endpoint = process.env.NANOBANANA_ENDPOINT || "https://api.nanobananaapi.ai/api/v1/image/gen";
  const model = process.env.NANOBANANA_MODEL || "google/nano-banana-pro/text-to-image";
  const immersivePrompt = buildImmersiveImagePrompt(prompt);

  const response = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: model,
      prompt: immersivePrompt,
      aspectRatio: "9:16",
      resolution: "2K"
    })
  }, 35000);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`NanoBanana API error: ${errorText.substring(0, 300)}`);
  }

  const payload = await response.json();
  const imageUrl = payload.image_url || payload.url || (payload.data?.[0]?.url) || (payload.output?.[0]) || (payload.output);
  if (!imageUrl || typeof imageUrl !== "string") {
    throw new Error("NanoBanana API response has no image URL");
  }

  return imageUrl;
}

function saveGeneratedImageBuffer(buffer, mimeType = "image/png", prefix = "image") {
  if (!fs.existsSync(GENERATED_IMAGE_DIR)) {
    fs.mkdirSync(GENERATED_IMAGE_DIR, { recursive: true });
  }
  const ext = mimeType.includes("jpeg") || mimeType.includes("jpg") ? "jpg" : "png";
  const filename = `${createRequestId(prefix)}.${ext}`;
  const filePath = path.join(GENERATED_IMAGE_DIR, filename);
  fs.writeFileSync(filePath, buffer);
  return `/generated-images/${filename}`;
}

function saveGeneratedImageFromBase64(base64Data, mimeType = "image/png", prefix = "gemini-image") {
  return saveGeneratedImageBuffer(Buffer.from(base64Data, "base64"), mimeType, prefix);
}

async function saveGeneratedImageFromUrl(imageUrl, prefix = "remote-image") {
  const response = await fetchWithTimeout(imageUrl, { method: "GET" }, 25000);
  if (!response.ok) {
    throw new Error(`Failed to download generated image: ${response.status}`);
  }
  const mimeType = response.headers.get("content-type") || "image/png";
  const buffer = Buffer.from(await response.arrayBuffer());
  return saveGeneratedImageBuffer(buffer, mimeType, prefix);
}

function extractGeminiImagePart(payload) {
  const candidates = payload.candidates || [];
  for (const candidate of candidates) {
    const parts = candidate.content?.parts || [];
    for (const part of parts) {
      const inlineData = part.inline_data || part.inlineData;
      if (inlineData?.data) {
        return {
          data: inlineData.data,
          mimeType: inlineData.mime_type || inlineData.mimeType || "image/png"
        };
      }
    }
  }
  return null;
}

async function generateWithGeminiImage(prompt) {
  const apiKey = getGeminiImageApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_IMAGE_API_KEY / GEMINI_API_KEY is not configured on the server");
  }

  const model = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image-preview";
  const endpoint = `${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const immersivePrompt = buildImmersiveImagePrompt(prompt);

  const response = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{
        parts: [{ text: immersivePrompt }]
      }],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"]
      }
    })
  }, 45000);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Gemini Image API error: ${errorText.substring(0, 500)}`);
  }

  const payload = await response.json();
  const imagePart = extractGeminiImagePart(payload);
  if (!imagePart) {
    throw new Error("Gemini Image API response has no image data");
  }

  return saveGeneratedImageFromBase64(imagePart.data, imagePart.mimeType);
}

function extractQwenImageUrl(payload) {
  const output = payload.output || payload;
  const choices = output.choices || payload.choices || [];
  for (const choice of choices) {
    const content = choice.message?.content || choice.content || [];
    if (Array.isArray(content)) {
      for (const part of content) {
        if (typeof part?.image === "string") return part.image;
        if (typeof part?.url === "string") return part.url;
      }
    }
  }
  const results = output.results || payload.results || [];
  const resultUrl = results[0]?.url || results[0]?.image;
  if (typeof resultUrl === "string") return resultUrl;
  throw new Error("Qwen Image response has no image URL");
}

async function generateWithQwenImage(prompt) {
  const apiKey = getQwenImageApiKey();
  if (!apiKey) {
    throw new Error("QWEN_IMAGE_API_KEY / DASHSCOPE_API_KEY / QWEN_API_KEY is not configured on the server");
  }

  const immersivePrompt = buildImmersiveImagePrompt(prompt);
  const response = await fetchWithTimeout(QWEN_IMAGE_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: getQwenImageModel(),
      input: {
        messages: [{
          role: "user",
          content: [{ text: immersivePrompt }]
        }]
      },
      parameters: {
        size: process.env.QWEN_IMAGE_SIZE || "928*1664"
      }
    })
  }, 60000);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Qwen Image API error: ${errorText.replace(/\s+/g, " ").trim().substring(0, 500)}`);
  }

  const payload = await response.json();
  const imageUrl = extractQwenImageUrl(payload);
  try {
    return await saveGeneratedImageFromUrl(imageUrl, "qwen-image");
  } catch (err) {
    console.warn("[QwenImage] Failed to persist returned image URL, using remote URL directly:", err.message);
    return imageUrl;
  }
}

async function generateWithWanx(prompt) {
  const apiKey = getWanxApiKey();
  if (!apiKey) {
    throw new Error("WANX_API_KEY / DASHSCOPE_API_KEY is not configured on the server");
  }

  const endpoint = process.env.WANX_ENDPOINT || "https://dashscope.aliyuncs.com/api/v1/services/aigc/text2image/image-synthesis";
  const model = process.env.WANX_MODEL || "wanx2.1-t2i-plus";
  const immersivePrompt = buildImmersiveImagePrompt(prompt);

  // 1. 提交异步生图任务
  const response = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
      "X-DashScope-Async": "enable"
    },
    body: JSON.stringify({
      model: model,
      input: {
        prompt: immersivePrompt
      },
      parameters: {
        size: "720*1280",
        n: 1
      }
    })
  }, 15000);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Wanx API Submit Task error: ${errorText.substring(0, 300)}`);
  }

  const submitPayload = await response.json();
  const taskId = submitPayload.output?.task_id;
  if (!taskId) {
    throw new Error("Wanx API response has no task_id");
  }

  console.log(`[Wanx] Task created successfully: ${taskId}. Polling for result...`);

  // 2. 轮询任务状态获取图片 URL (最大等待 35 秒)
  const pollUrl = `https://dashscope.aliyuncs.com/api/v1/tasks/${taskId}`;
  const startTime = Date.now();
  const maxWaitMs = 35000;
  const pollIntervalMs = 2500;

  while (Date.now() - startTime < maxWaitMs) {
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs));

    const pollResponse = await fetchWithTimeout(pollUrl, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${apiKey}`
      }
    }, 10000);

    if (!pollResponse.ok) {
      console.warn(`[Wanx] Polling error: ${pollResponse.status}`);
      continue;
    }

    const pollPayload = await pollResponse.json();
    const taskStatus = pollPayload.output?.task_status;

    if (taskStatus === "SUCCEEDED") {
      const results = pollPayload.output?.results;
      const imageUrl = results?.[0]?.url;
      if (!imageUrl) {
        throw new Error("Wanx generation succeeded but returned no image URL");
      }
      return imageUrl;
    } else if (taskStatus === "FAILED" || taskStatus === "UNKNOWN") {
      const errMsg = pollPayload.output?.message || "Task failed";
      throw new Error(`Wanx generation failed: ${errMsg}`);
    }

    console.log(`[Wanx] Task ${taskId} is still in status: ${taskStatus}...`);
  }

  throw new Error("Wanx image generation timed out while polling status");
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
      response_mime_type: "application/json"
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

  return validateGeminiResult(extractJson(textContent), localMetrics);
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
  return validateGeminiResult(extractJson(extractQwenText(payload)), localMetrics);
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

  const requestId = createRequestId("sound");
  const soundModel = AI_PROVIDER === "QWEN" ? QWEN_MODEL : (AI_PROVIDER === "GEMINI" ? GEMINI_MODEL : "local");
  console.log(`[EchoVibe API][SoundModel][START] ${requestId} provider=${AI_PROVIDER} model=${soundModel} mime=${mimeType} audioBase64Length=${audio.length}`);

  if (AI_PROVIDER === "LOCAL") {
    console.log(`[EchoVibe API][SoundModel][END] ${requestId} provider=LOCAL model=local`);
    sendJson(res, 200, {
      ...buildLocalAnalysis(localMetrics, "server local provider"),
      _provider: "LOCAL",
      _request_id: requestId
    });
    return;
  }

  try {
    const parsed = AI_PROVIDER === "QWEN"
      ? await analyzeWithQwen(audio, mimeType, localMetrics)
      : await analyzeWithGemini(audio, mimeType, localMetrics);
    console.log(`[EchoVibe API][SoundModel][END] ${requestId} provider=${AI_PROVIDER} state=${parsed.state_code} display_mood_words=${JSON.stringify(parsed.emotional_profile?.display_mood_words || [])}`);
    sendJson(res, 200, { ...parsed, _provider: AI_PROVIDER, _request_id: requestId });
  } catch (err) {
    console.error(`[EchoVibe API][SoundModel][FALLBACK] ${requestId} provider=${AI_PROVIDER} reason=${err.message}`);
    const local = buildLocalAnalysis(localMetrics, `${AI_PROVIDER} unavailable: ${err.message}`);
    sendJson(res, 200, {
      ...local,
      _fallback: true,
      _fallback_status: AI_PROVIDER,
      _fallback_reason: err.message,
      _request_id: requestId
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

function serveGeneratedImage(req, res, filename) {
  const safeName = path.basename(filename);
  const filePath = path.join(GENERATED_IMAGE_DIR, safeName);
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
      "Cache-Control": "no-cache"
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

  if (req.method === "POST" && parsedUrl.pathname === "/api/image-provider") {
    handleSetImageProvider(req, res);
    return;
  }

  if (req.method === "GET" && parsedUrl.pathname.startsWith("/generated-images/")) {
    const filename = path.basename(parsedUrl.pathname);
    serveGeneratedImage(req, res, filename);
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

  if (req.method === "POST" && parsedUrl.pathname === "/api/generate-image") {
    handleGenerateImage(req, res);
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
