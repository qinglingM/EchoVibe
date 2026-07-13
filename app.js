/* ==========================================================================
   EchoVibe (境音) - Core State Machine & Simulation Engine
   ========================================================================== */

// 1. Gemini 通感解析引擎 - 真实 Mock JSON 契约数据
// 数据结构严格遵循 TRD Output Schema，所有视觉参数直接驱动 CSS 变量
const MOCK_RESPONSES = {
  IDLE: {
    timestamp: 1715123458,
    state_code: "IDLE",
    haptic_profile: {
      pattern_id: "P_NONE",
      amplitude: 0,
      interval_ms: 0
    },
    visual_profile: {
      primary_hex: "#4A5568",
      secondary_hex: "#718096",
      blur_radius_px: 70,
      animation_speed_multiplier: 0.6
    },
    emotional_profile: {
      warmth: 0.3,
      energy: 0.08,
      softness: 0.7,
      intimacy: 0.5,
      density: 0.1,
      mood_keywords: ["calm", "still", "cool"]
    },
    journal_metadata: {
      should_record: false,
      vibe_prompt: "null"
    }
  },
  AMBIENT: {
    timestamp: 1715123457,
    state_code: "AMBIENT",
    haptic_profile: {
      pattern_id: "P_WAVE",
      amplitude: 120,
      interval_ms: 800
    },
    visual_profile: {
      primary_hex: "#F5A623",
      secondary_hex: "#D0021B",
      blur_radius_px: 60,
      animation_speed_multiplier: 0.8
    },
    emotional_profile: {
      warmth: 0.85,
      energy: 0.45,
      softness: 0.75,
      intimacy: 0.6,
      density: 0.4,
      mood_keywords: ["warm", "cozy", "gentle"]
    },
    journal_metadata: {
      should_record: true,
      vibe_prompt: "A warm, translucent amber fluid gently swirling inside a frosted glass sphere, soft golden hour lighting, cozy and elegant Parisian cafe aesthetic."
    }
  },
  ALERT: {
    timestamp: 1715123456,
    state_code: "ALERT",
    haptic_profile: {
      pattern_id: "P_SOS",
      amplitude: 255,
      interval_ms: 50
    },
    visual_profile: {
      primary_hex: "#FF3B30",
      secondary_hex: "#8A0404",
      blur_radius_px: 30,
      animation_speed_multiplier: 4.5
    },
    emotional_profile: {
      warmth: 0.1,
      energy: 0.95,
      softness: 0.05,
      intimacy: 0.3,
      density: 0.8,
      mood_keywords: ["urgent", "sharp", "loud"]
    },
    journal_metadata: {
      should_record: true,
      vibe_prompt: "A shattered dark crystal violently pulsating with sharp crimson and neon red light, intense cinematic lighting, unstable liquid glass dynamics, high contrast."
    }
  }
};

// 辅助函数：从 HEX 计算派生第三色（加深 40% 用于流体深度层）
function deriveTertiaryColor(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const darken = (v) => Math.max(0, Math.round(v * 0.4));
  return `#${darken(r).toString(16).padStart(2, '0')}${darken(g).toString(16).padStart(2, '0')}${darken(b).toString(16).padStart(2, '0')}`;
}

function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function getVisualPalette(visual = {}) {
  const palette = visual.color?.palette || visual.palette;
  if (Array.isArray(palette) && palette.length >= 4) return palette;
  return [
    visual.color?.primary_hex || visual.primary_hex || "#06B6D4",
    visual.color?.secondary_hex || visual.secondary_hex || "#3B82F6",
    visual.color?.accent_hex || "#EC4899",
    "#7C3AED"
  ];
}

function getVisualPrimary(visual = {}) {
  return visual.color?.primary_hex || visual.primary_hex || getVisualPalette(visual)[0];
}

function getVisualSecondary(visual = {}) {
  return visual.color?.secondary_hex || visual.secondary_hex || getVisualPalette(visual)[1];
}

function getVisualBlur(visual = {}) {
  return clampNumber(visual.material?.blur_radius ?? visual.blur_radius_px, 20, 80, 50);
}

function getVisualSpeed(visual = {}) {
  return clampNumber(visual.motion?.speed ?? visual.animation_speed_multiplier, 0.05, 5, 0.5);
}

function getVisualPrompt(data = {}) {
  return data.generation?.visual_prompt || data.journal?.description || data.journal_metadata?.vibe_prompt || data.vibe_prompt || "";
}

function compactPrompt(prompt, max = 96) {
  const text = String(prompt || "").replace(/\s+/g, " ").trim();
  if (!text || text === "null") return "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function getJournalTitle(data = {}, fallback = "LIVE VIBE") {
  return data.journal?.title || data.journal_card?.title || data.sound_identity?.sound_label || fallback;
}

function getJournalDescription(data = {}, fallback = "") {
  return data.journal?.description || data.journal_card?.description || fallback;
}

function getVisualCaptionData(data = {}) {
  const provider = String(data._provider || "").toUpperCase();
  const fallbackProvider = String(data._fallback_status || "").toUpperCase();
  const isModelResult = Boolean(provider && provider !== "LOCAL" && !data._fallback && !fallbackProvider);
  if (!isModelResult) {
    return { title: "", description: "", keywords: [] };
  }

  const rawTitle = data.journal?.title || data.journal_card?.title || "";
  const rawDescription = data.journal?.description || data.journal_card?.description || "";
  const modelMood = String(data.sound_profile?.mood || "").replace(/\s+/g, " ").trim();
  const soundLabel = String(data.sound_identity?.sound_label || "").replace(/\s+/g, " ").trim();
  let title = String(rawTitle || "").replace(/\s+/g, " ").trim();
  let description = String(rawDescription || "").replace(/\s+/g, " ").trim();
  const badTitle = /^(calm room|quiet room|idle|live vibe|living sound color|null)$/i;
  const badDescription = /^(create a single|create an abstract|abstract emotional visualization|null)/i;
  const badKeyword = /^(null|idle|ambient|calm room|quiet room|live vibe|living sound color|calm|soft|cool|warm|sparse|dense|energetic|lively|sharp|loud|close|crowded|urgent|quiet|slow|fast|neutral|fluid)$/i;
  const displayWords = Array.isArray(data.emotional_profile?.display_mood_words)
    ? data.emotional_profile.display_mood_words
        .map((word) => String(word || "").replace(/\s+/g, " ").trim())
        .filter((word) => word && !badKeyword.test(word))
        .slice(0, 3)
    : [];
  const keywords = displayWords;

  if (modelMood && !badKeyword.test(modelMood) && !keywords.some((word) => word.toLowerCase() === modelMood.toLowerCase())) {
    keywords.unshift(modelMood);
  }
  const visibleKeywords = keywords.slice(0, 3);

  if (!title || badTitle.test(title)) {
    title = visibleKeywords.length ? visibleKeywords.slice(0, 2).join(" & ") : soundLabel;
  }

  if (!description || badDescription.test(description)) {
    const feeling = visibleKeywords.length ? visibleKeywords.join(", ") : modelMood;
    description = feeling && soundLabel
      ? `${soundLabel} carrying a ${feeling} feeling.`
      : "";
  }

  return {
    title: badTitle.test(title) ? "" : title,
    description: badDescription.test(description) ? "" : description,
    keywords: visibleKeywords
  };
}

function formatVisualCardTitle(title = "") {
  return String(title || "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

/* ==========================================================================
   情绪粒子场（ParticleField）—— density → 数量/层次 的渲染通道
   同时消费其余四维：energy → 速度，softness → 形态（光点/碎片），
   intimacy → 分布半径（聚中心/铺全屏），warmth → 色彩偏移
   ========================================================================== */
class ParticleField {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    this.particles = [];
    this.params = null;
    this.rafId = null;
    if (this.ctx) {
      this._resize = this._resize.bind(this);
      window.addEventListener("resize", this._resize);
      this._resize();
    }
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = this.canvas.clientWidth * dpr;
    this.canvas.height = this.canvas.clientHeight * dpr;
  }

  configure(profile, palette, disabled) {
    if (!this.ctx) return;
    if (disabled || !profile) {
      this.stop();
      return;
    }
    this.params = {
      count: Math.round(6 + clamp01(profile.density) * 110),
      speed: 0.25 + clamp01(profile.energy) * 1.6,
      soft: clamp01(profile.softness),
      intimacy: clamp01(profile.intimacy),
      warmth: clamp01(profile.warmth),
      palette: Array.isArray(palette) && palette.length ? palette : ["#06B6D4", "#3B82F6", "#8B5CF6", "#10B981"]
    };
    if (!this.rafId) this._loop();
  }

  stop() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.particles = [];
    if (this.ctx) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  _spawn() {
    const { intimacy, palette, speed } = this.params;
    const w = this.canvas.width;
    const h = this.canvas.height;
    // 亲密 → 高斯聚拢在中心附近；开放 → 均匀铺满全屏
    const spread = 0.12 + (1 - intimacy) * 0.55;
    const gauss = () => (Math.random() + Math.random() + Math.random()) / 3 - 0.5;
    const angle = Math.random() * Math.PI * 2;
    return {
      x: w / 2 + gauss() * w * spread * 2,
      y: h / 2 + gauss() * h * spread * 2,
      vx: Math.cos(angle) * speed * 0.4,
      vy: Math.sin(angle) * speed * 0.4 - speed * 0.18, // 轻微上浮（清晨光粒感）
      size: (1.2 + Math.random() * 2.4) * (window.devicePixelRatio > 1 ? 1.4 : 1),
      color: palette[Math.floor(Math.random() * palette.length)],
      life: 0,
      maxLife: 240 + Math.random() * 360,
      spin: Math.random() * Math.PI * 2
    };
  }

  _loop() {
    this.rafId = requestAnimationFrame(() => this._loop());
    const { ctx, canvas, params } = this;
    if (!params) return;

    // 平滑增减粒子数量，避免状态切换时闪变
    while (this.particles.length < params.count) this.particles.push(this._spawn());
    if (this.particles.length > params.count) this.particles.length = params.count;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life++;
      p.x += p.vx * params.speed;
      p.y += p.vy * params.speed;
      if (p.life > p.maxLife || p.x < -20 || p.x > canvas.width + 20 || p.y < -20 || p.y > canvas.height + 20) {
        this.particles[i] = this._spawn();
        continue;
      }
      // 淡入淡出
      const fade = Math.min(p.life / 40, (p.maxLife - p.life) / 60, 1);
      ctx.globalAlpha = fade * (0.22 + params.soft * 0.3);
      ctx.fillStyle = p.color;

      if (params.soft > 0.45) {
        // 柔软：模糊圆形光点（绒毛/晨光感）
        ctx.shadowBlur = 6 + params.soft * 10;
        ctx.shadowColor = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      } else {
        // 尖锐：细长碎片（细刺/裂纹感）
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin + p.life * 0.02);
        ctx.fillRect(-p.size * 2.2, -p.size * 0.32, p.size * 4.4, p.size * 0.64);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }
}

function hexToRgb(hex) {
  const fallback = { r: 255, g: 255, b: 255 };
  if (!hex || !hex.startsWith("#") || hex.length < 7) return fallback;
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16)
  };
}

function rgbToHex({ r, g, b }) {
  return `#${Math.round(r).toString(16).padStart(2, "0")}${Math.round(g).toString(16).padStart(2, "0")}${Math.round(b).toString(16).padStart(2, "0")}`;
}

function mixHex(a, b, t) {
  const ratio = clamp01(t);
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * ratio,
    g: ca.g + (cb.g - ca.g) * ratio,
    b: ca.b + (cb.b - ca.b) * ratio
  });
}

function paletteFromAudio(metrics = {}) {
  const bass = clamp01(metrics.bassIntensity);
  const mid = clamp01(metrics.midPresence);
  const treble = clamp01(metrics.trebleIntensity);
  const bright = clamp01(metrics.brightness);
  const rhythm = clamp01(metrics.rhythmDensity);
  const contrast = clamp01(metrics.dynamicContrast);

  if (bass > 0.46 && treble > 0.32) return ["#7C3AED", "#06B6D4", "#FACC15", "#EC4899"];
  if (bass > 0.5) return ["#1E1B4B", "#7C2D12", "#BE123C", "#F97316"];
  if (treble > 0.48 || bright > 0.52) return ["#22D3EE", "#A3E635", "#FDE047", "#F0FDFA"];
  if (rhythm > 0.44 || contrast > 0.38) return ["#EC4899", "#F97316", "#FACC15", "#14B8A6"];
  if (mid > 0.36) return ["#F59E0B", "#FB7185", "#EF4444", "#06B6D4"];
  return ["#06B6D4", "#3B82F6", "#8B5CF6", "#10B981"];
}

// 2. State Machine Manager
class EchoVibeStateMachine {
  constructor() {
    this.currentState = "IDLE";
    this.isLowBattery = false;
    this.isOffline = false;
    this.isMicDenied = false;
    this.hapticTimer = null;

    // LIVE 模式属性
    this.isLiveMode = false;
    this.mic = null;
    this.gemini = null;
    this.storage = null;
    this.isProcessing = false;  // 防止并发 API 调用
    this.aiProvider = "LOCAL";
    this.liveLevel = 0;
    this.liveSpectrum = [];
    this.liveMetrics = {};
    this.livePalette = ["#06B6D4", "#3B82F6", "#8B5CF6", "#10B981"];
    this.semanticPalette = ["#4A5568", "#718096", "#A7B0C2", "#1E2229"];
    this.lastSemanticRequestAt = 0;
    this.lastSemanticMetrics = null;
    this.lastLiveLevelAt = 0;
    this.micStatusLabel = "未启动";
    this.homeGrowthRenderer = null;
    this._lastGeneratedPrompt = null;
    this._activeVisualPrompt = null;
    this._pendingHomeVisual = null;
    this._homeVisualRequestInFlight = false;
    this.imageRequestSeq = 0;

    // UI Elements
    this.appContainer = document.getElementById("appContainer");
    this.radarWorkspace = document.getElementById("radarWorkspace");
    this.immersiveVisual = document.getElementById("immersiveVisual");
    this.immersiveVisualImage = document.getElementById("immersiveVisualImage");
    this.glassLens = document.getElementById("glassLens");
    this.glassLensWrapper = document.getElementById("glassLensWrapper");
    this.soundStateTag = document.getElementById("soundStateTag");
    this.soundSentiment = document.getElementById("soundSentiment");
    this.soundDescription = document.getElementById("soundDescription");
    this.visualFavoriteBtn = document.getElementById("visualFavoriteBtn");
    this.alertCard = document.getElementById("alertCard");
    this.hapticContainer = document.getElementById("hapticContainer");
    this.permissionOverlay = document.getElementById("permissionOverlay");
    this.jsonCode = document.getElementById("jsonCode");

    // Monitor Elements
    this.monColor1 = document.getElementById("monColor1");
    this.monColor2 = document.getElementById("monColor2");
    this.monBlur = document.getElementById("monBlur");
    this.monSpeed = document.getElementById("monSpeed");
    this.monHaptic = document.getElementById("monHaptic");
    this.monLatency = document.getElementById("monLatency");
    this.monFragments = document.getElementById("monFragments");
    this.monMicStatus = document.getElementById("monMicStatus");
    this.liveStatus = document.getElementById("liveStatus");
    this.quotaWarning = document.getElementById("quotaWarning"); // 新增：API 超限警告条
    this.apiWarningText = document.getElementById("apiWarningText");
    this.micIndicator = document.getElementById("micIndicator");
    this.micDot = this.micIndicator?.querySelector(".mic-dot");

    // Waveform Elements
    this.microWaveform = document.getElementById("microWaveform");

    // 情绪坐标系渲染通道
    this.moodKeywordsEl = document.getElementById("moodKeywords");
    this.emotionColorStrip = document.getElementById("emotionColorStrip");
    this.particleField = new ParticleField(document.getElementById("particleCanvas"));
    this.currentEmotion = null;
    this.currentMoodKeywords = [];
  }

  init() {
    // 初始化 LIVE 模式模块
    this.gemini = new GeminiEngine();
    this.mic = new MicrophoneCapture();
    this.storage = new VibeStorage();
    this.storage.init();
    this.loadRuntimeConfig();

    // 全局回调：当云端声音模型异常导致降级时，显示真实错误信息
    window.onGeminiQuotaExceeded = (exceeded, detail = {}) => {
      if (this.quotaWarning) {
        if (exceeded) {
          if (this.apiWarningText) {
            const statusText = detail.status ? `API ${detail.status}` : "API 异常";
            const reasonText = this._formatApiErrorReason(detail.reason || "");
            const provider = detail.provider || this.aiProvider || "声音模型";
            this.apiWarningText.innerText = `⚠️ ${provider} ${statusText}${reasonText}。已启用本地声学兜底。`;
          }
          this.quotaWarning.classList.add("active");
        } else {
          this.quotaWarning.classList.remove("active");
        }
      }
    };

    // 麦克风回调绑定
    this.mic.onAudioReady = (base64, mimeType, localMetrics) => this._onAudioChunk(base64, mimeType, localMetrics);
    this.mic.onError = (msg) => this._onMicError(msg);
    this.mic.onStatusChange = (status) => this._onMicStatusChange(status);
    this.mic.onVolumeChange = (metrics) => this._onMicVolume(metrics);

    this.transitionTo("IDLE");
    this.startMicroWaveformAnimation();
  }

  _formatApiErrorReason(reason) {
    if (!reason) return "";

    if (reason.includes("Failed to fetch")) {
      return "：本机代理连接失败，通常是服务刚重启或页面没有从 localhost 打开";
    }

    if (reason.includes("User location is not supported")) {
      return "：当前网络出口地区不支持 Gemini API";
    }

    if (reason.includes("FAILED_PRECONDITION")) {
      return `：${reason.replace("FAILED_PRECONDITION:", "").trim().substring(0, 80)}`;
    }

    return `：${reason.substring(0, 100)}`;
  }

  async loadRuntimeConfig() {
    try {
      const response = await fetch("/api/runtime-config");
      if (!response.ok) return;
      const config = await response.json();
      window.echoVibeRuntimeConfig = config;
      this.aiProvider = config.ai_provider || "LOCAL";
      if (Number.isFinite(Number(config.semantic_min_interval_ms))) {
        ECHOV_CONFIG.SEMANTIC_MIN_INTERVAL_MS = Number(config.semantic_min_interval_ms);
      }
      if (Number.isFinite(Number(config.semantic_significant_delta))) {
        ECHOV_CONFIG.SEMANTIC_SIGNIFICANT_DELTA = Number(config.semantic_significant_delta);
      }
      if (this.monLatency) {
        this.monLatency.title = `AI provider: ${this.aiProvider}`;
      }
      console.info("[EchoVibe Test][RuntimeConfig]", {
        soundProvider: this.aiProvider,
        qwenModel: config.qwen_model,
        geminiModel: config.gemini_model,
        imageProvider: config.image_provider,
        imageModel: config.image_model,
        imageProviderMode: config.image_provider_mode,
        semanticMinIntervalMs: config.semantic_min_interval_ms,
        semanticSignificantDelta: config.semantic_significant_delta
      });
      return config;
    } catch (err) {
      console.warn("[Runtime] 配置读取失败:", err.message);
      return null;
    }
  }

  async setImageProvider(provider) {
    const response = await fetch("/api/image-provider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider })
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || payload.message || `Provider switch failed: ${response.status}`);
    }
    window.echoVibeRuntimeConfig = {
      ...(window.echoVibeRuntimeConfig || {}),
      ...payload
    };
    console.info("[EchoVibe Test][ImageProvider]", payload);
    return payload;
  }

  // Handle State Transitions
  transitionTo(stateName) {
    console.log(`[State Machine] Transitioning to: ${stateName}`);

    // Safety check for permissions
    if (this.isMicDenied) {
      this.applyMicDeniedUI();
      return;
    }

    this.currentState = stateName;
    const data = MOCK_RESPONSES[stateName];

    // Update Control Panel Active Button Status
    document.querySelectorAll(".btn-state").forEach(btn => {
      btn.classList.remove("active");
      if (btn.getAttribute("data-state") === stateName) {
        btn.classList.add("active");
      }
    });

    // Determine transition speed & curve based on specs
    let duration = 800; // default AMBIENT
    let easing = "ease-out";

    if (stateName === "IDLE") {
      duration = 2000;
      easing = "ease-in-out";
    } else if (stateName === "ALERT") {
      duration = 100;
      easing = "linear"; // Quick force break
    }

    // Apply CSS transition timing
    this.appContainer.style.setProperty("--transition-duration", `${duration}ms`);
    this.appContainer.style.setProperty("--transition-easing", easing);

    // 精准绑定：所有视觉参数直接从声音 schema 的 visual_profile 派生
    const visual = data.visual_profile || {};
    const semanticPalette = getVisualPalette(visual);
    this.semanticPalette = semanticPalette;
    let blurRadius = getVisualBlur(visual);
    let primaryColor = getVisualPrimary(visual);
    let secondaryColor = getVisualSecondary(visual);
    let speedMultiplier = getVisualSpeed(visual);
    let tertiaryColor = deriveTertiaryColor(primaryColor);

    // 不透明度按状态直接分级 —— 确保每个状态的流体色块都清晰可感知
    let blobOpacity;
    if (stateName === "IDLE") {
      blobOpacity = 0.35;   // 幽暗微光，呼吸感
    } else if (stateName === "AMBIENT") {
      blobOpacity = 0.55;   // 温暖沉浸，明显可见
    } else {
      blobOpacity = 0.85;   // 浓烈充满，紧迫侵略
    }

    // Apply Battery Saver Mode override
    if (this.isLowBattery) {
      blurRadius = 0;
      speedMultiplier = 0;
      blobOpacity = 0.4;
      primaryColor = stateName === "ALERT" ? "#990000" : "#22252a";
      secondaryColor = stateName === "ALERT" ? "#cc3300" : "#1a1c20";
      tertiaryColor = "#0a0a0a";
    }

    // Apply Offline fallback simulation
    if (this.isOffline && stateName !== "ALERT") {
      primaryColor = "#374151";
      secondaryColor = "#1F2937";
      tertiaryColor = "#111827";
      speedMultiplier = 0.2;
      blobOpacity = 0.1;
    }

    // CSS 变量精准绑定：每个变量都直接映射一个 JSON 字段
    this.appContainer.style.setProperty("--glass-blur", `${blurRadius}px`);      // ← blur_radius_px
    this.appContainer.style.setProperty("--blob-c1", primaryColor);              // ← primary_hex
    this.appContainer.style.setProperty("--blob-c2", secondaryColor);            // ← secondary_hex
    this.appContainer.style.setProperty("--blob-c3", tertiaryColor);             // ← 派生深度色
    this.appContainer.style.setProperty("--blob-c4", semanticPalette[3] || (stateName === "AMBIENT" ? "#EC4899" : tertiaryColor));
    this.appContainer.style.setProperty("--blob-speed", `${16 / Math.max(0.05, speedMultiplier)}s`); // ← animation_speed_multiplier
    this.appContainer.style.setProperty("--blob-opacity", blobOpacity);
    this.appContainer.style.setProperty("--glass-scale", stateName === "ALERT" ? "1.08" : "1.0");
    this.applyVisualTranslator(visual);

    // 情绪坐标系通道（五维 → 视觉映射入口）
    this.applyEmotionalProfile(data.emotional_profile);
    this.triggerVisualGrowth();

    // 更新文字内容 & 状态标签色（色值与 primary_hex 联动）
    this.soundStateTag.innerText = data.state_code;
    this.soundStateTag.style.color = stateName === "ALERT" ? "#FF3B30" : (stateName === "AMBIENT" ? "#F5A623" : "var(--text-secondary)");

    if (stateName === "IDLE") {
      this.soundSentiment.innerText = "LISTENING";
      this.soundDescription.innerText = "安静室内 · 空调白噪音与键盘敲击";
      this.alertCard.classList.remove("active");
    } else if (stateName === "AMBIENT") {
      this.soundSentiment.innerText = "PARIS CAFÉ";
      this.soundDescription.innerText = "手风琴 · 咖啡馆絮语 · 瓷杯碰撞";
      this.alertCard.classList.remove("active");
    } else if (stateName === "ALERT") {
      this.soundSentiment.innerText = "EEW 地震速报";
      this.soundDescription.innerText = "日本紧急地震速报已触发！";

      // Setup and trigger Alert Card
      if (this.isOffline) {
        document.getElementById("alertTitle").innerText = "高危警报 (Gemma 本地)";
        document.getElementById("alertSubtitle").innerText = "本地模型识别出 EEW 警报特征！网路连线异常。";
      } else {
        document.getElementById("alertTitle").innerText = "EEW 紧急地震速报";
        document.getElementById("alertSubtitle").innerText = "检测到日本 EEW 警报声与倒计时播报，请立即避难！";
      }
      this.alertCard.classList.add("active");
    }

    // Haptic / Vibration simulation
    this.triggerHapticSimulation(data.haptic_profile);

    // Update JSON code representation
    this.updateJsonInspector(data);

    // Update hardware status monitor values
    this.monColor1.innerText = primaryColor;
    this.monColor2.innerText = secondaryColor;
    this.monBlur.innerText = `${blurRadius}px`;
    this.monSpeed.innerText = `${speedMultiplier}x`;
    this.monHaptic.innerText = `${data.haptic_profile.amplitude} / 255 (${data.haptic_profile.pattern_id})`;
  }

  /**
   * LIVE 模式专用：接收 Gemini API 返回的原始 JSON，直接驱动 UI
   * 与 transitionTo() 的区别：不从 MOCK_RESPONSES 查找，而是直接使用 API 返回的真实数据
   */
  transitionWithLiveJSON(apiData) {
    console.log(`[LIVE] 收到 Gemini 响应:`, apiData.state_code);

    if (this.isMicDenied) {
      this.applyMicDeniedUI();
      return;
    }

    const stateName = apiData.state_code;
    this.currentState = stateName;

    // 一旦有图片视觉，短暂的 IDLE 分析也不应把当前视觉清空。
    const hasPersistentVisual = Boolean(
      this._activeVisualPrompt || this._homeVisualRequestInFlight || this.homeGrowthRenderer
    );
    const hasVisibleVisual = Boolean(
      (this._activeVisualPrompt && this.immersiveVisualImage?.classList.contains("is-visible")) ||
      this.homeGrowthRenderer
    );
    this.setFullScreenVisualMode(hasVisibleVisual);
    if (this.homeGrowthRenderer && typeof this.homeGrowthRenderer.setAudioState === "function") {
      this.homeGrowthRenderer.setAudioState(apiData);
    }

    // 更新手动按钮的 active 状态（只是视觉反馈，按钮本身在 LIVE 模式下已禁用）
    document.querySelectorAll(".btn-state").forEach(btn => {
      btn.classList.remove("active");
      if (btn.getAttribute("data-state") === stateName) {
        btn.classList.add("active");
      }
    });

    // 过渡时间与曲线
    let duration = 800;
    let easing = "ease-out";
    if (stateName === "IDLE") { duration = 2000; easing = "ease-in-out"; }
    else if (stateName === "ALERT") { duration = 100; easing = "linear"; }

    this.appContainer.style.setProperty("--transition-duration", `${duration}ms`);
    this.appContainer.style.setProperty("--transition-easing", easing);

    // 直接从 API JSON 提取视觉参数；优先使用新 nested schema，旧扁平字段兜底。
    const visual = apiData.visual_profile || {};
    const semanticPalette = getVisualPalette(visual);
    this.semanticPalette = semanticPalette;
    let blurRadius = getVisualBlur(visual);
    let primaryColor = semanticPalette[0] || getVisualPrimary(visual);
    let secondaryColor = semanticPalette[1] || getVisualSecondary(visual);
    let speedMultiplier = getVisualSpeed(visual);
    let tertiaryColor = semanticPalette[2] || deriveTertiaryColor(primaryColor);

    let blobOpacity;
    if (stateName === "IDLE") blobOpacity = 0.35;
    else if (stateName === "AMBIENT") blobOpacity = 0.55;
    else blobOpacity = 0.85;

    if (this.isLowBattery) {
      blurRadius = 0; speedMultiplier = 0; blobOpacity = 0.4;
      primaryColor = stateName === "ALERT" ? "#990000" : "#22252a";
      secondaryColor = stateName === "ALERT" ? "#cc3300" : "#1a1c20";
      tertiaryColor = "#0a0a0a";
    }

    // CSS 变量绑定
    this.appContainer.style.setProperty("--glass-blur", `${blurRadius}px`);
    this.appContainer.style.setProperty("--blob-c1", primaryColor);
    this.appContainer.style.setProperty("--blob-c2", secondaryColor);
    this.appContainer.style.setProperty("--blob-c3", tertiaryColor);
    this.appContainer.style.setProperty("--blob-c4", semanticPalette[3] || deriveTertiaryColor(secondaryColor));
    this.appContainer.style.setProperty("--blob-speed", `${16 / Math.max(0.05, speedMultiplier)}s`);
    this.appContainer.style.setProperty("--blob-opacity", blobOpacity);
    this.appContainer.style.setProperty("--glass-scale", stateName === "ALERT" ? "1.08" : "1.0");
    this.applyVisualTranslator(visual);

    // 情绪坐标系通道（五维 → 视觉映射入口）
    this.applyEmotionalProfile(apiData.emotional_profile);
    this.triggerVisualGrowth();

    // 更新文字——LIVE 模式使用 visual_prompt 作为描述
    this.soundStateTag.innerText = apiData.state_code;
    this.soundStateTag.style.color = stateName === "ALERT" ? "#FF3B30" : (stateName === "AMBIENT" ? "#F5A623" : "var(--text-secondary)");

    const prompt = getVisualPrompt(apiData);
    const promptPreview = compactPrompt(prompt);

    if (stateName === "IDLE") {
      if (!hasPersistentVisual) {
        this.soundSentiment.innerText = "Listening";
        this.soundDescription.innerText = promptPreview || "安静环境 · 声音通感引擎待命";
        this.renderMoodChips([]);
      }
      this.alertCard.classList.remove("active");
    } else if (stateName === "AMBIENT") {
      if (!this._activeVisualPrompt && !this._homeVisualRequestInFlight) {
        this.hideSoundCaption();
      }
      this.alertCard.classList.remove("active");
    } else if (stateName === "ALERT") {
      if (!hasPersistentVisual) {
        this.soundSentiment.innerText = "";
        this.soundDescription.innerText = promptPreview || "危险声音已检测！";
        document.getElementById("alertTitle").innerText = "";
        document.getElementById("alertSubtitle").innerText = promptPreview || "检测到危险声音，请立即采取行动！";
        this.alertCard.classList.add("active");
      }
    }

    this.triggerHapticSimulation(apiData.haptic_profile);
    this.updateJsonInspector(apiData);

    this.monColor1.innerText = primaryColor;
    this.monColor2.innerText = secondaryColor;
    this.monBlur.innerText = `${blurRadius}px`;
    this.monSpeed.innerText = `${speedMultiplier}x`;
    this.monHaptic.innerText = `${apiData.haptic_profile.amplitude} / 255 (${apiData.haptic_profile.pattern_id})`;

    // Homepage image generation and growth reveal integration
    if (prompt && prompt !== "null" && stateName !== "IDLE") {
      const isCurrentVisual = prompt === this._activeVisualPrompt;
      const isCurrentRequest = prompt === this._lastGeneratedPrompt;

      if (!isCurrentVisual && !isCurrentRequest) {
        if (this._homeVisualRequestInFlight) {
          // 只保留最新一张，当前图片和当前 Three.js 动效继续完整播放。
          this._pendingHomeVisual = { prompt, apiData };
        } else {
          this._lastGeneratedPrompt = prompt;
          this.generateAndRevealHomeVisual(prompt, apiData);
        }
      }
    }
  }

  async generateAndRevealHomeVisual(prompt, apiData) {
    this._homeVisualRequestInFlight = true;
    const hasExistingVisual = Boolean(
      this._activeVisualPrompt &&
      (this.immersiveVisualImage?.classList.contains("is-visible") || this.homeGrowthRenderer)
    );
    const requestId = `image-${++this.imageRequestSeq}`;
    const runtimeConfig = window.echoVibeRuntimeConfig || {};
    console.info(`[EchoVibe Test][ImageModel][START] ${requestId}`, {
      trigger: "home-visual",
      provider: runtimeConfig.image_provider || "server-selected",
      model: runtimeConfig.image_model || "server-selected",
      endpoint: "/api/generate-image",
      sourceSoundProvider: apiData._provider || apiData._fallback_status || this.aiProvider,
      sourceSoundState: apiData.state_code,
      prompt
    });
    console.log(`[HomeVisual] Requesting image generation for prompt: "${prompt}"`);
    const lensContentEl = document.querySelector(".lens-content");

    try {
      const response = await fetch("/api/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          audio_json: apiData
        })
      });

      if (!response.ok) {
        throw new Error(`Server returned status ${response.status}`);
      }

      const payload = await response.json();
      const imageUrl = payload.image_url;

      if (imageUrl) {
        console.info(`[EchoVibe Test][ImageModel][END] ${requestId}`, {
          engine: payload.engine || runtimeConfig.image_provider || "unknown",
          imageUrl,
          serverRequestId: payload.request_id || null,
          promptMode: payload.prompt_mode || "unknown",
          promptPreview: payload.prompt_preview || null
        });
        console.log(`[HomeVisual] Image generated successfully: ${imageUrl}`);
        if (lensContentEl) {
          lensContentEl.style.transition = "none";
          lensContentEl.style.opacity = hasExistingVisual ? "0.96" : "0";
        }

        if (typeof GrowthRenderer !== "undefined") {
          const canTransitionInPlace = Boolean(
            this.homeGrowthRenderer &&
            !this.homeGrowthRenderer.disposed &&
            this.homeGrowthRenderer.imageTexture &&
            typeof this.homeGrowthRenderer.transitionToImage === "function"
          );
          if (!canTransitionInPlace) {
            if (this.homeGrowthRenderer) this.homeGrowthRenderer.dispose();
            this.homeGrowthRenderer = new GrowthRenderer(this.immersiveVisual);
          }
          this.homeGrowthRenderer.setColors(apiData.visual_profile);
          this.homeGrowthRenderer.setAudioState(apiData);

          try {
            const showPairedCaption = () => {
              if (this._activeVisualPrompt !== prompt) return;
              const hasCaption = this.renderSoundCaption(apiData);
              if (lensContentEl && hasCaption) {
                lensContentEl.style.transition = "opacity 2.2s cubic-bezier(0.16, 1, 0.3, 1)";
                lensContentEl.style.opacity = "0";
                requestAnimationFrame(() => {
                  lensContentEl.style.opacity = "0.96";
                });
              }
            };

            let visualArrivalPromise;
            if (canTransitionInPlace) {
              visualArrivalPromise = this.homeGrowthRenderer.transitionToImage(imageUrl, 3200, () => {
                this._activeVisualPrompt = prompt;
                this.setFullScreenVisualMode(true);
                showPairedCaption();
              });
            } else {
              await this.homeGrowthRenderer.loadImage(imageUrl);
              this._activeVisualPrompt = prompt;
              this.setFullScreenVisualMode(true);
              if (this.immersiveVisualImage && !hasExistingVisual) {
                this.immersiveVisualImage.classList.remove("is-visible");
                this.immersiveVisualImage.src = imageUrl;
              }
              visualArrivalPromise = this.homeGrowthRenderer.startGrowth(3600);
              window.setTimeout(showPairedCaption, 450);
            }

            await visualArrivalPromise;
            if (this.immersiveVisualImage) {
              this.immersiveVisualImage.src = imageUrl;
              this.immersiveVisualImage.classList.remove("is-visible");
            }
          } catch (growthErr) {
            console.warn("[HomeVisual] WebGL growth reveal failed, falling back to image fade:", growthErr);
            this._activeVisualPrompt = prompt;
            const hasCaption = this.renderSoundCaption(apiData);
            if (this.immersiveVisualImage) {
              if (!hasExistingVisual) this.immersiveVisualImage.classList.remove("is-visible");
              this.immersiveVisualImage.src = imageUrl;
            }
            if (lensContentEl) {
              lensContentEl.style.opacity = hasCaption ? "0.96" : "0";
            }
            if (this.immersiveVisualImage) {
              this.immersiveVisualImage.classList.add("is-visible");
            }
          }

          if (!this.appContainer.classList.contains("full-screen-visual")) {
            this.setFullScreenVisualMode(true);
          }

          if (lensContentEl && this.currentState !== "IDLE") {
            const captionVisible = !lensContentEl.classList.contains("visual-caption-hidden");
            lensContentEl.style.opacity = captionVisible ? "0.96" : "0";
          }
        } else if (this.immersiveVisualImage) {
          this._activeVisualPrompt = prompt;
          const hasCaption = this.renderSoundCaption(apiData);
          if (lensContentEl && hasCaption) {
            lensContentEl.style.transition = "opacity 1.2s ease";
            lensContentEl.style.opacity = "0.96";
          }
          await new Promise((resolve) => {
            const img = new Image();
            img.onload = resolve;
            img.onerror = resolve;
            img.src = imageUrl;
          });
          this.immersiveVisualImage.src = imageUrl;
          this.immersiveVisualImage.classList.add("is-visible");
          this.setFullScreenVisualMode(true);
        }
      } else {
        throw new Error("No image URL returned or returned to IDLE");
      }
    } catch (err) {
      console.error(`[EchoVibe Test][ImageModel][ERROR] ${requestId}`, {
        message: err.message,
        prompt
      });
      console.error("[HomeVisual] Failed to generate/show home visual:", err);
      // Fallback
      if (!this._activeVisualPrompt) {
        this.setFullScreenVisualMode(false);
      }
    } finally {
      this._homeVisualRequestInFlight = false;

      // 当前图片完整播放后，再生成并切换到最新排队图片。
      const nextVisual = this._pendingHomeVisual;
      this._pendingHomeVisual = null;
      if (nextVisual && nextVisual.prompt !== this._activeVisualPrompt) {
        this._lastGeneratedPrompt = nextVisual.prompt;
        this.generateAndRevealHomeVisual(nextVisual.prompt, nextVisual.apiData);
      }
    }
  }

  renderSoundCaption(apiData) {
    const caption = getVisualCaptionData(apiData);
    const lensContentEl = document.querySelector(".lens-content");
    const palette = getVisualPalette(apiData.visual_profile || {});
    const hasPalette = Array.isArray(palette) && palette.length > 0;
    const hasCaption = Boolean(caption.title || caption.description || caption.keywords.length || hasPalette);

    if (!hasCaption) {
      this.hideSoundCaption();
      return false;
    }

    if (lensContentEl) lensContentEl.classList.remove("visual-caption-hidden");
    this.soundSentiment.innerText = caption.title ? formatVisualCardTitle(caption.title) : "Sound Color";
    this.soundDescription.innerText = caption.description || "Audio emotion translated into color and form.";
    this.renderMoodChips(caption.keywords);
    this.renderEmotionColorStrip(palette);
    return true;
  }

  hideSoundCaption() {
    const lensContentEl = document.querySelector(".lens-content");
    if (lensContentEl) {
      lensContentEl.classList.add("visual-caption-hidden");
      lensContentEl.style.opacity = "0";
    }
    this.soundSentiment.innerText = "";
    this.soundDescription.innerText = "";
    this.renderMoodChips([]);
    this.renderEmotionColorStrip([]);
  }

  setFullScreenVisualMode(enabled) {
    if (!this.appContainer) return;
    this.appContainer.classList.toggle("full-screen-visual", enabled);
    document.body.classList.toggle("immersive-visual-active", enabled);
    if (enabled && this.particleField) {
      this.particleField.stop();
    }
    const lensContentEl = document.querySelector(".lens-content");
    if (enabled && this.glassLensWrapper) {
      this.glassLensWrapper.classList.remove("visual-growing");
    }
    if (!enabled && lensContentEl) {
      lensContentEl.classList.remove("visual-caption-hidden");
      lensContentEl.style.opacity = "";
      lensContentEl.style.transition = "";
    }
    if (!enabled && this.immersiveVisualImage) {
      this.immersiveVisualImage.classList.remove("is-visible");
      this.immersiveVisualImage.removeAttribute("src");
    }
    if (!enabled && this.homeGrowthRenderer) {
      this.homeGrowthRenderer.dispose();
      this.homeGrowthRenderer = null;
    }
  }

  // ============ 情绪坐标系（声音情绪翻译器 v1）============

  applyVisualTranslator(visual = {}) {
    const style = this.appContainer.style;
    const material = visual.material || {};
    const shape = visual.shape || {};
    const motion = visual.motion || {};
    const particles = visual.particles || {};
    const composition = visual.composition || {};

    const expansion = clamp01(shape.expansion_level);
    const symmetry = clamp01(shape.symmetry);
    const shapeComplexity = clamp01(shape.shape_complexity ?? visual.shape_complexity);
    const pulse = clamp01(motion.pulse_intensity ?? visual.pulse_intensity);
    const particleDensity = clamp01(particles.density);
    const transparency = clamp01(material.transparency ?? 0.88);

    style.setProperty("--visual-expansion", expansion);
    style.setProperty("--visual-symmetry", symmetry);
    style.setProperty("--visual-complexity", shapeComplexity);
    style.setProperty("--visual-pulse", pulse);
    style.setProperty("--visual-particle-density", particleDensity);
    style.setProperty("--visual-transparency", transparency);
    style.setProperty("--visual-grow-scale", (0.86 + expansion * 0.22).toFixed(3));
    style.setProperty("--visual-edge-softness", material.edge_quality === "sharp_luminous" ? 0.18 : 0.82);
    style.setProperty("--visual-layout-spread", composition.space === "open" ? 1 : 0);

    const shapeFamily = Array.isArray(shape.shape_family) ? shape.shape_family.join(" ") : "";
    this.appContainer.dataset.shapeFamily = shapeFamily || "flow";
    this.appContainer.dataset.motion = motion.movement || "slow_gentle_pulse";
  }

  triggerVisualGrowth() {
    if (!this.glassLensWrapper) return;
    if (this.appContainer.classList.contains("full-screen-visual")) return;
    this.glassLensWrapper.classList.remove("visual-growing");
    // Restart the growth keyframe on each semantic JSON update.
    void this.glassLensWrapper.offsetWidth;
    this.glassLensWrapper.classList.add("visual-growing");
  }

  /**
   * 五维情绪 → 视觉通道的映射入口（产品框架 v1 第二节映射表）：
   *   warmth   → 色温遮罩（琥珀 ↔ 蓝灰）+ 镜头光晕色 + 粒子色偏
   *   energy   → 呼吸速度/幅度（emoBreath）+ 粒子速度
   *   softness → 镜头边线锐度、外沿光晕绒毛度、形变节奏、粒子形态（光点/碎片）
   *   intimacy → 镜头构图缩放（聚拢/铺开）+ 色温光晕范围 + 粒子分布半径
   *   density  → 粒子数量
   */
  applyEmotionalProfile(profile) {
    if (!profile || typeof profile !== "object") return;
    this.currentEmotion = profile;

    const style = this.appContainer.style;
    const warmth = clamp01(profile.warmth);
    style.setProperty("--emo-warmth", warmth);
    style.setProperty("--emo-energy", clamp01(profile.energy));
    style.setProperty("--emo-softness", clamp01(profile.softness));
    style.setProperty("--emo-intimacy", clamp01(profile.intimacy));
    style.setProperty("--emo-density", clamp01(profile.density));

    // warmth → 色温：暖端琥珀 (245,166,35)，冷端蓝灰 (96,130,168)；
    // 越偏离中性，色温存在感越强
    const lerp = (a, b) => Math.round(a + (b - a) * warmth);
    const r = lerp(96, 245), g = lerp(130, 166), b = lerp(168, 35);
    const tintAlpha = (0.05 + Math.abs(warmth - 0.5) * 0.3).toFixed(3);
    style.setProperty("--emo-tint-soft", `rgba(${r}, ${g}, ${b}, ${tintAlpha})`);

    // display_mood_words → 模型为前台生成的情绪词。不要用机器坐标标签兜底。
    if (Array.isArray(profile.display_mood_words) && profile.display_mood_words.length) {
      this.currentMoodKeywords = profile.display_mood_words;
      this.renderMoodChips(profile.display_mood_words);
    } else {
      this.currentMoodKeywords = [];
      this.renderMoodChips([]);
    }

    // 首页默认雷达不展示粒子层，避免顶部出现难以理解的漂浮光点。
    this.particleField.configure(
      profile,
      this.semanticPalette,
      true
    );
  }

  renderMoodChips(keywords = []) {
    if (!this.moodKeywordsEl) return;
    const cleanKeywords = (Array.isArray(keywords) ? keywords : [])
      .map((word) => String(word || "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 3);

    this.moodKeywordsEl.innerHTML = "";
    cleanKeywords.forEach((word, i) => {
      const chip = document.createElement("span");
      chip.className = "mood-chip";
      chip.style.animationDelay = `${i * 0.12}s`;
      chip.textContent = word;
      this.moodKeywordsEl.appendChild(chip);
    });
  }

  renderEmotionColorStrip(palette = []) {
    if (!this.emotionColorStrip) return;
    const colors = (Array.isArray(palette) ? palette : [])
      .map((color) => String(color || "").trim())
      .filter((color) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color))
      .slice(0, 5);

    this.emotionColorStrip.innerHTML = "";
    colors.forEach((color, index) => {
      const swatch = document.createElement("span");
      swatch.className = "emotion-color-swatch";
      swatch.style.backgroundColor = color;
      swatch.style.animationDelay = `${index * 0.08}s`;
      this.emotionColorStrip.appendChild(swatch);
    });
  }

  // ============ LIVE 模式编排方法 ============

  /**
   * 开启 LIVE 模式：麦克风 → Gemini API → UI 驱动
   */
  async enableLiveMode() {
    this.isLiveMode = true;
    console.log("[LIVE] 实时拾音模式已开启");

    // 重置全局警告状态
    window.geminiQuotaExceeded = false;
    if (this.quotaWarning) this.quotaWarning.classList.remove("active");

    // 禁用手动按钮
    document.querySelectorAll(".btn-state").forEach(btn => btn.classList.add("disabled"));
    this.liveStatus.classList.add("active");
    this.monMicStatus.innerText = "启动中...";

    // 启动麦克风
    await this.mic.startListening();
  }

  /**
   * 关闭 LIVE 模式
   */
  disableLiveMode() {
    this.isLiveMode = false;
    console.log("[LIVE] 实时拾音模式已关闭");

    this.mic.stopListening();

    // 恢复手动按钮
    document.querySelectorAll(".btn-state").forEach(btn => btn.classList.remove("disabled"));
    this.liveStatus.classList.remove("active");
    this.monMicStatus.innerText = "未启动";
    this.monLatency.innerText = "— ms";
    this.liveLevel = 0;
    this.liveSpectrum = [];
    this.lastLiveLevelAt = 0;
    this.micStatusLabel = "未启动";
    this.appContainer.style.setProperty("--haptic-pulse-scale", 1);
    if (this.micDot) {
      this.micDot.style.backgroundColor = "#10b981";
      this.micDot.style.boxShadow = "0 0 8px #10b981";
    }
  }

  /**
   * 麦克风音频切片就绪回调 —— 发送到 Gemini API (带上本地特征数据)
   */
  async _onAudioChunk(base64Audio, mimeType, localMetrics) {
    if (!this.isLiveMode || this.isProcessing) {
      console.log("[LIVE] 跳过本次切片（上一次还在处理中）");
      return;
    }

    this.isProcessing = true;
    const shouldRequestSemantic = this._shouldRequestSemanticAnalysis(localMetrics);
    this.monLatency.innerText = shouldRequestSemantic ? `⏳ ${this.aiProvider} 请求中...` : "本地特征";
    this.monLatency.style.color = shouldRequestSemantic ? "var(--text-secondary)" : "#10b981";
    if (shouldRequestSemantic) {
      this.lastSemanticRequestAt = performance.now();
      this.lastSemanticMetrics = { ...localMetrics };
      console.info("[EchoVibe Test][SoundModel][QUEUE]", {
        provider: this.aiProvider,
        reason: "semantic-analysis",
        mimeType,
        localMetrics
      });
    } else {
      console.info("[EchoVibe Test][SoundModel][SKIP]", {
        reason: "local-throttle-or-quiet",
        localMetrics
      });
    }

    try {
      const result = shouldRequestSemantic
        ? await this.gemini.analyzeAudio(base64Audio, mimeType, localMetrics)
        : this.gemini.analyzeLocal(localMetrics, "semantic request throttled");

      // 更新延迟监控
      this.monLatency.innerText = shouldRequestSemantic ? `${this.gemini.lastLatencyMs} ms (${this.aiProvider})` : "0 ms (本地)";

      if (result._fallback) {
        this.monLatency.innerText += " (本地降级)";
        this.monLatency.style.color = "#f59e0b"; // Amber warning for fallback
      } else if (!shouldRequestSemantic) {
        this.monLatency.style.color = "#10b981";
      } else {
        if (typeof window.onGeminiQuotaExceeded === "function") {
          window.onGeminiQuotaExceeded(false);
        }
        this.monLatency.style.color = this.gemini.lastLatencyMs > 3000 ? "#ff4d4d" : "var(--accent-cyan)";
      }

      // 用 Gemini 返回的真实 JSON 驱动 UI
      this.transitionWithLiveJSON(result);

      // Firebase 存储检查
      if (result.journal_metadata?.should_record && this.storage) {
        const currentLocation = document.getElementById("locationText")?.innerText || "Unknown";
        const saved = await this.storage.saveVibeFragment(result, currentLocation);
        if (saved) {
          this.monFragments.innerText = `${this.storage.todayCount} / ${this.storage.MAX_DAILY_FRAGMENTS}`;
          if (window.journal) {
            window.journal.refreshTodayIfOpen();
          }
        }
      }

    } catch (err) {
      console.error("[LIVE] 处理音频切片失败:", err);
      this.monLatency.innerText = "❌ 接口错误";
      this.monLatency.style.color = "#ff4d4d";
    } finally {
      this.isProcessing = false;
    }
  }

  _shouldRequestSemanticAnalysis(metrics = {}) {
    const now = performance.now();
    const minInterval = ECHOV_CONFIG.SEMANTIC_MIN_INTERVAL_MS ?? 2500;
    const quietEnergy = metrics.energy || 0;
    const quietMax = metrics.maxVol || 0;
    if (quietEnergy < 0.025 && quietMax < 1.2) return false;
    if (!this.lastSemanticRequestAt) return true;
    if (now - this.lastSemanticRequestAt >= minInterval) return true;

    const previous = this.lastSemanticMetrics || {};
    const energyDelta = Math.abs((metrics.energy || 0) - (previous.energy || 0));
    const brightnessDelta = Math.abs((metrics.brightness || 0) - (previous.brightness || 0));
    const bassDelta = Math.abs((metrics.bassIntensity || 0) - (previous.bassIntensity || 0));
    const rhythmDelta = Math.abs((metrics.rhythmDensity || 0) - (previous.rhythmDensity || 0));
    const contrast = metrics.dynamicContrast || 0;
    const significantThreshold = ECHOV_CONFIG.SEMANTIC_SIGNIFICANT_DELTA ?? 0.10;

    return (
      energyDelta >= significantThreshold ||
      brightnessDelta >= significantThreshold ||
      bassDelta >= significantThreshold ||
      rhythmDelta >= significantThreshold ||
      contrast >= 0.34
    );
  }

  /**
   * 麦克风错误回调
   */
  _onMicError(msg) {
    console.error("[LIVE] 麦克风错误:", msg);
    this.monMicStatus.innerText = `❌ ${msg.substring(0, 20)}`;
  }

  _onMicStatusChange(status) {
    const labels = {
      active: "✅ 实时拾音中",
      cooldown: "⏳ 冷却等待中",
      inactive: "未启动",
      denied: "❌ 权限被拒"
    };
    this.micStatusLabel = labels[status] || status;
    this.monMicStatus.innerText = this.micStatusLabel;
  }

  _onMicVolume(metrics) {
    if (!this.isLiveMode) return;

    this.liveLevel = metrics.level || 0;
    this.liveSpectrum = Array.isArray(metrics.spectrum) ? metrics.spectrum : [];
    this.liveMetrics = metrics || {};
    this.livePalette = paletteFromAudio(metrics);
    this.lastLiveLevelAt = performance.now();

    const levelText = Math.round(this.liveLevel).toString().padStart(2, "0");
    if (this.monMicStatus && this.micStatusLabel !== "未启动") {
      const energy = Math.round((metrics.energy || 0) * 100).toString().padStart(2, "0");
      const activity = Math.round((metrics.activity || 0) * 100).toString().padStart(2, "0");
      const flux = Math.round((metrics.spectralFluxNorm || metrics.spectralFlux || 0) * 100).toString().padStart(2, "0");
      this.monMicStatus.innerText = `${this.micStatusLabel} · 音量 ${levelText} · 能量 ${energy} · 活跃 ${activity} · Flux ${flux}`;
    }

    this._applyLiveAudioVisual(metrics);
  }

  _applyLiveAudioVisual(metricsOrLevel) {
    if (this.isLowBattery) return;

    const metrics = typeof metricsOrLevel === "number" ? { level: metricsOrLevel } : (metricsOrLevel || {});
    const level = metrics.level || 0;
    const energy = Math.max(clamp01(metrics.visualEnergy), clamp01(metrics.energy), Math.min(1, level / 26));
    const brightness = clamp01(metrics.brightness);
    const bass = clamp01(metrics.bassIntensity);
    const treble = clamp01(metrics.trebleIntensity);
    const rhythm = clamp01(metrics.rhythmDensity);
    const contrast = clamp01(metrics.dynamicContrast);
    const normalized = Math.max(energy, rhythm, contrast * 0.95, bass * 0.55, treble * 0.45);
    const baseScale = this.currentState === "ALERT" ? 1.08 : 1;
    const pulseScale = 1 + normalized * 0.24 + bass * 0.075;
    const palette = this.livePalette || paletteFromAudio(metrics);
    const semantic = this.semanticPalette || palette;
    const colorBlend = Math.min(0.95, 0.38 + normalized * 0.62);
    const primaryColor = mixHex(semantic[0] || palette[0], palette[0], colorBlend);
    const secondaryColor = mixHex(semantic[1] || palette[1], palette[1], colorBlend);
    const tertiaryColor = mixHex(semantic[2] || palette[2], palette[2], colorBlend);
    const quaternaryColor = mixHex(semantic[3] || palette[3], palette[3], colorBlend);
    const dotColor = level >= 24 || energy > 0.75 ? "#ff4d4d" : (level >= 2.4 || energy > 0.12 ? primaryColor : "#10b981");
    const glowSize = 8 + normalized * 24;
    const liveBlur = Math.round(74 - normalized * 46 - brightness * 12);
    const liveSpeed = Math.max(2.2, 16 - normalized * 11.5 - rhythm * 6.2 - contrast * 4.2);
    const blobOpacity = Math.min(0.96, 0.34 + normalized * 0.66 + treble * 0.1);

    this.appContainer.style.setProperty("--haptic-pulse-scale", pulseScale.toFixed(3));
    this.appContainer.style.setProperty("--glass-scale", (baseScale + normalized * 0.08 + rhythm * 0.04).toFixed(3));
    this.appContainer.style.setProperty("--glass-blur", `${Math.max(20, liveBlur)}px`);
    this.appContainer.style.setProperty("--blob-c1", primaryColor);
    this.appContainer.style.setProperty("--blob-c2", secondaryColor);
    this.appContainer.style.setProperty("--blob-c3", tertiaryColor);
    this.appContainer.style.setProperty("--blob-c4", quaternaryColor);
    this.appContainer.style.setProperty("--blob-speed", `${liveSpeed.toFixed(2)}s`);
    this.appContainer.style.setProperty("--blob-opacity", blobOpacity.toFixed(2));

    if (this.micDot) {
      this.micDot.style.backgroundColor = dotColor;
      this.micDot.style.boxShadow = `0 0 ${glowSize.toFixed(0)}px ${dotColor}`;
    }

    if ((level > 2 || energy > 0.07 || rhythm > 0.05) && this.currentState !== "ALERT") {
      this.hapticContainer.classList.add("haptic-active");
      this.appContainer.style.setProperty("--haptic-color", this.colorWithAlpha(primaryColor, 0.22 + normalized * 0.5));
      this.appContainer.style.setProperty("--haptic-speed", `${Math.max(300, 1350 - normalized * 860 - rhythm * 480)}ms`);
    } else if (this.currentState === "IDLE") {
      this.hapticContainer.classList.remove("haptic-active");
    }

    this.monColor1.innerText = primaryColor;
    this.monColor2.innerText = secondaryColor;
    this.monBlur.innerText = `${Math.max(20, liveBlur)}px`;
    this.monSpeed.innerText = `${(16 / liveSpeed).toFixed(2)}x`;
  }

  colorWithAlpha(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
  }

  // Simulate Haptic Pulses visually and via CSS shake
  triggerHapticSimulation(hapticProfile) {
    if (!hapticProfile) return;
    // Clear previous timers
    if (this.hapticTimer) {
      clearInterval(this.hapticTimer);
      this.hapticTimer = null;
    }
    this.hapticContainer.classList.remove("haptic-active");
    this.glassLens.style.animation = ""; // 交还给 CSS：形变节奏由 softness 通道 (--emo-softness) 控制

    // 沉浸式图片模式不再让旧雷达的震动缩放影响全屏画面。
    if (this.appContainer.classList.contains("full-screen-visual")) return;

    const amplitude = hapticProfile.amplitude;
    const interval = hapticProfile.interval_ms;
    const pattern = hapticProfile.pattern_id;

    if (amplitude === 0 || this.isLowBattery) {
      // No haptics in IDLE or Battery Saver
      this.appContainer.style.setProperty("--haptic-pulse-scale", 1);
      return;
    }

    // Activate haptic ripple wave rings
    this.hapticContainer.classList.add("haptic-active");
    const hapticSpeed = (pattern === "P_TAP" || pattern === "P_SOFT")
      ? Math.max(1400, interval * 1.6)
      : interval * 3;
    this.appContainer.style.setProperty("--haptic-speed", `${hapticSpeed}ms`);

    let ringColor = "rgba(255, 255, 255, 0.15)";
    if (pattern === "P_TAP" || pattern === "P_SOFT") {
      ringColor = "rgba(255, 214, 184, 0.34)";
    } else if (this.currentState === "AMBIENT") {
      ringColor = "rgba(6, 182, 212, 0.4)";
    } else if (this.currentState === "ALERT") {
      ringColor = "rgba(239, 68, 68, 0.6)";
    }
    this.appContainer.style.setProperty("--haptic-color", ringColor);

    // Vibration Shake Loop (representing phone motor ticking)
    const shakeTime = 50; // duration of a single shake visual spike
    this.hapticTimer = setInterval(() => {
      // Shake effect on the glass glassmorphism lens
      if (this.currentState === "ALERT") {
        this.glassLensWrapper.style.animation = "shakeEffect 0.1s linear";
        setTimeout(() => {
          this.glassLensWrapper.style.animation = "";
        }, 100);
      } else {
        // Soft heave for music / gentle touch
        const scale = (pattern === "P_TAP" || pattern === "P_SOFT") ? "scale(1.012)" : "scale(1.03)";
        this.glassLensWrapper.style.transform = scale;
        setTimeout(() => {
          this.glassLensWrapper.style.transform = "scale(1.0)";
        }, pattern === "P_TAP" || pattern === "P_SOFT" ? 420 : 200);
      }
    }, interval);
  }

  ensureDisplaySchema(data) {
    const visual = data.visual_profile || {};
    const palette = getVisualPalette(visual);
    const emotional = data.emotional_profile || {
      warmth: 0.3,
      energy: data.state_code === "ALERT" ? 0.95 : 0.12,
      softness: data.state_code === "ALERT" ? 0.08 : 0.68,
      intimacy: 0.5,
      density: data.state_code === "ALERT" ? 0.8 : 0.16,
      mood_keywords: data.state_code === "ALERT" ? ["urgent", "sharp"] : ["calm", "soft"]
    };
    const stateCode = data.state_code || "IDLE";
    const nestedVisual = visual.color ? visual : {
      color: {
        temperature: emotional.warmth > 0.66 ? "warm" : emotional.warmth < 0.36 ? "cool" : "neutral",
        primary_hex: getVisualPrimary(visual),
        secondary_hex: getVisualSecondary(visual),
        accent_hex: palette[2],
        palette
      },
      material: {
        style_id: "soft_warm_glow",
        transparency: 0.9,
        blur_radius: getVisualBlur(visual),
        texture: emotional.softness > 0.62 ? "soft_translucent_silk" : "crisp_liquid_glass",
        edge_quality: emotional.softness > 0.62 ? "rounded_soft" : "sharp_luminous",
        surface: "liquid_glass_diffusion"
      },
      shape: {
        shape_family: emotional.softness > 0.68 ? ["flow", "veil", "mist"] : ["flow", "ribbon", "fold"],
        shape_complexity: clamp01(visual.shape_complexity ?? 0.25),
        symmetry: clamp01(emotional.softness * 0.45 + emotional.intimacy * 0.25),
        center_of_mass: emotional.intimacy > 0.52 ? "center" : "distributed",
        expansion_level: stateCode === "ALERT" ? 0.88 : clamp01(0.16 + emotional.energy * 0.54),
        random_seed: 48372
      },
      motion: {
        speed: getVisualSpeed(visual),
        movement: stateCode === "ALERT" ? "rapid_warning_pulse" : "slow_gentle_pulse",
        flow_direction: emotional.intimacy > 0.55 ? "inward_outward" : "upward_drift",
        pulse_intensity: clamp01(visual.pulse_intensity ?? 0.15)
      },
      particles: {
        density: clamp01(emotional.density),
        size: emotional.softness > 0.58 ? "small" : "fine_shards",
        brightness: clamp01(0.22 + emotional.energy * 0.4),
        movement: emotional.energy > 0.55 ? "lively_float" : "slow_float"
      },
      composition: {
        layout: emotional.intimacy > 0.55 ? "center_focused" : "spacious_field",
        space: emotional.intimacy > 0.55 ? "intimate" : "open",
        visual_weight: stateCode === "ALERT" ? "sharp_urgent_bloom" : "soft_center_glow"
      },
      ...visual,
      palette
    };
    const prompt = data.generation?.visual_prompt || [
      "Create an abstract emotional visualization of sound.",
      `The artwork represents the emotional feeling carried by a ${data.sound_identity?.sound_label || stateCode.toLowerCase()} sound, not the literal sound source.`,
      "Soft Warm Glow aesthetic. Highly translucent layered forms. Liquid glass diffusion.",
      `Use abstract ${(nestedVisual.shape?.shape_family || ["flow", "veil"]).join(" and ")} structures.`,
      "Full-bleed immersive image with no visible enclosing boundary.",
      "Avoid sphere, orb, ellipse boundary, circular ring, frame, border, rounded rectangle, card, panel, container outline, literal object, animal shape, text and icon."
    ].join("\n");

    return {
      ...data,
      sound_identity: data.sound_identity || {
        sound_label: stateCode === "IDLE" ? "quiet room" : stateCode === "ALERT" ? "sharp alert sound" : "environmental sound",
        sound_category: stateCode === "ALERT" ? "alert" : "ambient",
        confidence: 0.7
      },
      state: data.state || {
        state_code: stateCode === "AMBIENT" ? "ACTIVE" : stateCode,
        attention_level: stateCode === "ALERT" ? "CRITICAL" : stateCode === "AMBIENT" ? "MEDIUM" : "LOW"
      },
      visual_profile: nestedVisual,
      emotional_profile: emotional,
      journal: data.journal || {
        should_record: Boolean(data.journal_metadata?.should_record),
        title: data.journal_card?.title || null,
        description: data.journal_card?.description || null
      },
      generation: {
        style_lock: "soft_warm_glow",
        variation_mode: "controlled_random",
        avoid: ["sphere", "orb", "ellipse_boundary", "circular_ring", "frame", "border", "rounded_rectangle", "card", "panel", "container_outline", "literal_object", "animal_shape", "text", "icon"],
        ...(data.generation || {}),
        visual_prompt: prompt
      }
    };
  }

  // Update visual code inspector with syntax highlights
  updateJsonInspector(data) {
    let cleanData = this.ensureDisplaySchema({ ...data });
    if (this.isOffline) {
      cleanData.journal_metadata.should_record = false;
      cleanData.journal_metadata.vibe_prompt = "[Offline] Gemma direct dispatch triggered.";
    }

    const jsonStr = JSON.stringify(cleanData, null, 2);

    // Inline color mapping for code inspector
    this.jsonCode.innerHTML = jsonStr.replace(
      /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
      (match) => {
        let cls = 'number';
        if (/^"/.test(match)) {
          if (/:$/.test(match)) {
            cls = 'key';
          } else {
            cls = 'string';
          }
        } else if (/true|false/.test(match)) {
          cls = 'boolean';
        }

        let color = '#fff';
        if (cls === 'key') color = '#ec4899'; // pink
        else if (cls === 'string') color = '#10b981'; // green
        else if (cls === 'number') color = '#fbbf24'; // yellow
        else if (cls === 'boolean') color = '#3b82f6'; // blue

        return `<span style="color: ${color}">${match}</span>`;
      }
    );
  }

  // Micro Spectrum waves animating inside the lens
  startMicroWaveformAnimation() {
    const bars = this.microWaveform.querySelectorAll(".bar");

    setInterval(() => {
      bars.forEach(bar => {
        let minHeight = 3;
        let maxHeight = 8;

        if (this.currentState === "AMBIENT" && !this.isLowBattery) {
          minHeight = 6;
          maxHeight = 22;
        } else if (this.currentState === "ALERT" && !this.isLowBattery) {
          minHeight = 12;
          maxHeight = 24;
        } else if (this.isLowBattery) {
          // Flatten lines to represent inactive UI rendering in battery save
          minHeight = 3;
          maxHeight = 3;
        }

        const hasLiveAudio = this.isLiveMode && performance.now() - this.lastLiveLevelAt < 600;
        if (hasLiveAudio) {
          const index = Array.prototype.indexOf.call(bars, bar);
          const bandLevel = this.liveSpectrum[index] ?? Math.min(1, this.liveLevel / 28);
          const levelBoost = Math.max(Math.min(1, this.liveLevel / 24), clamp01(this.liveMetrics.energy));
          const liveHeight = 3 + Math.max(bandLevel, levelBoost * 0.32) * 21;
          bar.style.height = `${Math.max(3, Math.min(24, liveHeight))}px`;

          const palette = this.livePalette || ["#10b981", "#06b6d4", "#f59e0b", "#ec4899"];
          bar.style.backgroundColor = palette[index % palette.length];
          bar.style.opacity = `${0.55 + Math.min(0.45, bandLevel * 0.45 + levelBoost * 0.25)}`;
          return;
        }

        const height = Math.floor(Math.random() * (maxHeight - minHeight + 1)) + minHeight;
        bar.style.height = `${height}px`;

        // Colors corresponding to states
        if (this.currentState === "ALERT") {
          bar.style.backgroundColor = "#ff4d4d";
        } else if (this.currentState === "AMBIENT") {
          bar.style.backgroundColor = "#06b6d4";
        } else {
          bar.style.backgroundColor = "rgba(255,255,255,0.4)";
        }
      });
    }, 120);
  }

  // Battery saver Toggle Handler
  setLowBattery(value) {
    this.isLowBattery = value;
    const batteryText = document.getElementById("batteryText");
    const batteryLevel = document.getElementById("batteryLevel");

    if (value) {
      batteryText.innerText = "15%";
      batteryText.style.color = "#ef4444";
      batteryLevel.style.width = "15%";
      batteryLevel.style.backgroundColor = "#ef4444";

      // Stop blob dynamic animations (battery save)
      document.getElementById("blobPrimary").style.animationPlayState = "paused";
      document.getElementById("blobSecondary").style.animationPlayState = "paused";
      document.getElementById("blobTertiary").style.animationPlayState = "paused";
    } else {
      batteryText.innerText = "85%";
      batteryText.style.color = "var(--text-secondary)";
      batteryLevel.style.width = "85%";
      batteryLevel.style.backgroundColor = "#10b981";

      // Resume blob animations
      document.getElementById("blobPrimary").style.animationPlayState = "running";
      document.getElementById("blobSecondary").style.animationPlayState = "running";
      document.getElementById("blobTertiary").style.animationPlayState = "running";
    }

    // Refresh current state
    this.transitionTo(this.currentState);
  }

  // Network Fallback Toggle Handler
  setOffline(value) {
    this.isOffline = value;
    const gpsIndicator = document.getElementById("gpsIndicator");
    const locationText = document.getElementById("locationText");

    if (value) {
      locationText.innerText = "OFFLINE (Local Gemma)";
      gpsIndicator.style.opacity = 0.5;
    } else {
      locationText.innerText = "Paris, France";
      gpsIndicator.style.opacity = 1;
    }

    // Refresh current state
    this.transitionTo(this.currentState);
  }

  // Mic Permission Denied Trigger
  setMicDenied(value) {
    this.isMicDenied = value;
    if (value) {
      this.applyMicDeniedUI();
    } else {
      this.permissionOverlay.classList.remove("active");
      this.transitionTo(this.currentState);
    }
  }

  applyMicDeniedUI() {
    this.permissionOverlay.classList.add("active");

    // Dead visual profile
    this.appContainer.style.setProperty("--glass-blur", "15px");
    this.appContainer.style.setProperty("--blob-c1", "#22252a");
    this.appContainer.style.setProperty("--blob-c2", "#111215");
    this.appContainer.style.setProperty("--blob-opacity", 0.05);

    if (this.hapticTimer) {
      clearInterval(this.hapticTimer);
    }
    this.hapticContainer.classList.remove("haptic-active");
  }
}

class EchoVibeJournal {
  constructor(storage) {
    this.storage = storage;
    this.selectedDate = new Date();
    this.visibleMonth = new Date(this.selectedDate.getFullYear(), this.selectedDate.getMonth(), 1);
    this.monthSummary = {};
    this.fragments = [];
    this.activeFragment = null;

    this.drawer = document.getElementById("journalDrawer");
    this.calendarGrid = document.getElementById("journalCalendarGrid");
    this.monthLabel = document.getElementById("journalMonthLabel");
    this.dayLabel = document.getElementById("journalDayLabel");
    this.countPill = document.getElementById("journalCountPill");
    this.gallery = document.getElementById("journalGallery");
    this.empty = document.getElementById("journalEmpty");
    this.btnPrevMonth = document.getElementById("btnPrevMonth");
    this.btnNextMonth = document.getElementById("btnNextMonth");
    this.btnGenerate = document.getElementById("btnGenerateJournal");
    this.btnNotify = document.getElementById("btnNotifyJournal");

    this.modal = document.getElementById("journalModal");
    this.modalBackdrop = document.getElementById("journalModalBackdrop");
    this.btnCloseModal = document.getElementById("btnCloseJournalModal");
    this.modalMedia = document.getElementById("journalModalMedia");
    this.growthRenderer = null;
    this._playedFragmentIds = new Set(); // track which fragments have played growth animation
    this.modalKicker = document.getElementById("journalModalKicker");
    this.modalTitle = document.getElementById("journalModalTitle");
    this.modalPrompt = document.getElementById("journalModalPrompt");
    this.modalMeta = document.getElementById("journalModalMeta");
    this.btnShare = document.getElementById("btnShareJournal");
    this.btnDownload = document.getElementById("btnDownloadJournal");
  }

  init() {
    this.btnPrevMonth?.addEventListener("click", () => this.shiftMonth(-1));
    this.btnNextMonth?.addEventListener("click", () => this.shiftMonth(1));
    this.btnGenerate?.addEventListener("click", () => this.generateSelectedDay());
    this.btnNotify?.addEventListener("click", () => this.enableNotifications());
    this.btnCloseModal?.addEventListener("click", () => this.closeModal());
    this.modalBackdrop?.addEventListener("click", () => this.closeModal());
    this.btnShare?.addEventListener("click", () => this.shareActiveFragment());
    this.btnDownload?.addEventListener("click", () => this.downloadActiveFragment());
    this.updateNotificationButton();
  }

  async open() {
    this.drawer.classList.add("open");
    await this.refresh();
  }

  close() {
    this.drawer.classList.remove("open");
  }

  async refresh() {
    await this.loadMonth();
    await this.loadSelectedDate();
    this.renderCalendar();
    this.renderGallery();
  }

  async refreshTodayIfOpen() {
    const selectedKey = this.getDateKey(this.selectedDate);
    const todayKey = this.getDateKey(new Date());
    if (selectedKey === todayKey) await this.refresh();
  }

  async loadMonth() {
    const monthKey = this.getMonthKey(this.visibleMonth);
    const payload = await this.storage.getMonthSummary(monthKey);
    this.monthSummary = payload.days || {};
  }

  async loadSelectedDate() {
    const dateKey = this.getDateKey(this.selectedDate);
    const fragments = await this.storage.getFragmentsByDate(dateKey);
    this.fragments = Array.isArray(fragments) ? fragments : [];
  }

  async shiftMonth(delta) {
    this.visibleMonth = new Date(this.visibleMonth.getFullYear(), this.visibleMonth.getMonth() + delta, 1);
    this.selectedDate = new Date(this.visibleMonth.getFullYear(), this.visibleMonth.getMonth(), 1);
    await this.refresh();
  }

  async selectDate(date) {
    this.selectedDate = date;
    this.visibleMonth = new Date(date.getFullYear(), date.getMonth(), 1);
    await this.refresh();
    this.tick();
  }

  renderCalendar() {
    const year = this.visibleMonth.getFullYear();
    const month = this.visibleMonth.getMonth();
    const monthKey = this.getMonthKey(this.visibleMonth);
    const selectedKey = this.getDateKey(this.selectedDate);
    const firstDay = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const startOffset = (firstDay.getDay() + 6) % 7;

    this.monthLabel.innerText = monthKey.replace("-", ".");
    this.dayLabel.innerText = this.formatLongDate(this.selectedDate);
    this.calendarGrid.innerHTML = "";

    for (let i = 0; i < startOffset; i++) {
      const blank = document.createElement("button");
      blank.className = "journal-day is-empty";
      this.calendarGrid.appendChild(blank);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const dateKey = this.getDateKey(date);
      const summary = this.monthSummary[dateKey];
      const button = document.createElement("button");
      button.className = "journal-day";
      if (dateKey === selectedKey) button.classList.add("is-selected");
      if (summary?.count) button.classList.add("has-fragments");
      if (summary?.latest?.visual_profile?.primary_hex) {
        button.style.setProperty("--day-color", summary.latest.visual_profile.primary_hex);
      }
      button.innerHTML = `
        <span class="journal-day-number">${day}</span>
        ${summary?.count ? `<span class="journal-day-count">${summary.count}</span>` : ""}
      `;
      button.addEventListener("click", () => this.selectDate(date));
      this.calendarGrid.appendChild(button);
    }
  }

  renderGallery() {
    const max = this.storage.MAX_DAILY_FRAGMENTS || 5;
    this.countPill.innerText = `${this.fragments.length} / ${max} fragments`;
    this.btnGenerate.disabled = this.fragments.length === 0;
    this.gallery.innerHTML = "";
    this.empty.classList.toggle("active", this.fragments.length === 0);

    for (const fragment of this.fragments) {
      const card = document.createElement("article");
      card.className = "journal-card";
      card.style.setProperty("--card-c1", this.colorAlpha(fragment.visual_profile?.primary_hex || "#06b6d4", 0.72));
      card.style.setProperty("--card-c2", this.colorAlpha(fragment.visual_profile?.secondary_hex || "#f59e0b", 0.62));
      card.style.setProperty("--card-c3", this.colorAlpha(this.getMediaPalette(fragment)[2], 0.48));

      const mediaTitle = fragment.media?.title || this.stateTitle(fragment.state_code);
      const imageUrl = fragment.media?.image_url;
      card.innerHTML = `
        <div class="journal-media-placeholder">
          ${imageUrl ? `<img src="${imageUrl}" class="journal-card-image" alt="AI Generated Synesthesia Art" loading="lazy">` : ""}
          <div class="journal-card-title">${this.escapeHtml(mediaTitle)}</div>
          <div class="play-btn" aria-hidden="true"></div>
        </div>
        <div class="journal-info">
          <span class="j-date">${this.formatTime(fragment.timestamp)}</span>
          <span class="j-loc">${this.escapeHtml(fragment.location || "Unknown")}</span>
          <span class="j-tag">${this.escapeHtml(fragment.emotion_tag || fragment.state_code)}</span>
          <p class="j-prompt">${this.escapeHtml(fragment.vibe_prompt || "")}</p>
        </div>
      `;
      card.addEventListener("click", () => this.openModal(fragment));
      this.gallery.appendChild(card);
    }
  }

  async generateSelectedDay() {
    const dateKey = this.getDateKey(this.selectedDate);
    this.btnGenerate.disabled = true;
    this.btnGenerate.innerText = "🌱 生图中...";

    try {
      const payload = await this.storage.generateDailyMedia(dateKey);
      this.fragments = payload.fragments || this.fragments;
      this.renderGallery();

      // If we got an image, auto-open the first fragment with growth animation
      const generatedFragment = this.fragments.find(f => f.media?.image_url);
      if (generatedFragment) {
        this.btnGenerate.innerText = "🌿 生长中...";
        // Mark as not-yet-played so openModal will trigger the animation
        this._playedFragmentIds.delete(generatedFragment.id);
        this.openModal(generatedFragment);
      }

      this.notify(`日记卡片已生成`, payload.media?.title || "你的声音颜色已经归档。");
    } catch (err) {
      console.error("[Journal] 生成失败:", err);
      this.notify("日记生成失败", err.message);
    } finally {
      this.btnGenerate.innerText = "生成今日卡片";
      this.btnGenerate.disabled = this.fragments.length === 0;
    }
  }

  openModal(fragment) {
    this.activeFragment = fragment;
    const palette = this.getMediaPalette(fragment);
    this.modalMedia.style.setProperty("--modal-c1", this.colorAlpha(palette[0], 0.72));
    this.modalMedia.style.setProperty("--modal-c2", this.colorAlpha(palette[1], 0.62));
    this.modalMedia.style.setProperty("--modal-c3", this.colorAlpha(palette[2], 0.5));

    // Dispose previous growth renderer if any
    if (this.growthRenderer) {
      this.growthRenderer.dispose();
      this.growthRenderer = null;
    }

    const imageUrl = fragment.media?.image_url;
    const shouldPlayGrowth = imageUrl && !this._playedFragmentIds.has(fragment.id);

    if (imageUrl) {
      // Keep the fallback img for CSS fallback / non-WebGL
      this.modalMedia.innerHTML = `<img src="${imageUrl}" class="journal-modal-image${shouldPlayGrowth ? " growth-pending" : ""}" alt="AI Generated Synesthesia Art">`;
      const modalImage = this.modalMedia.querySelector(".journal-modal-image");

      // Initialize GrowthRenderer on top
      if (typeof GrowthRenderer !== "undefined") {
        this.growthRenderer = new GrowthRenderer(this.modalMedia);
        this.growthRenderer.setColors(fragment.visual_profile);

        if (shouldPlayGrowth) {
          // First time: load image + play growth animation
          this.growthRenderer.loadImage(imageUrl).then(() => {
            this.growthRenderer.startGrowth(3600).then(() => {
              this._playedFragmentIds.add(fragment.id);
              modalImage?.classList.remove("growth-pending");
            });
          }).catch((err) => {
            console.warn("[Journal] WebGL growth reveal failed, showing static image:", err);
            modalImage?.classList.remove("growth-pending");
          });
        } else {
          // Already played: show full bloom immediately
          this.growthRenderer.loadImage(imageUrl).then(() => {
            this.growthRenderer.showFullBloom();
          }).catch(() => {
            modalImage?.classList.remove("growth-pending");
          });
        }
      } else {
        modalImage?.classList.remove("growth-pending");
      }
    } else {
      this.modalMedia.innerHTML = "";
    }

    this.modalKicker.innerText = `${fragment.state_code} · ${fragment.emotion_tag || "memory"}`;
    this.modalTitle.innerText = fragment.media?.title || this.stateTitle(fragment.state_code);
    this.modalPrompt.innerText = fragment.media?.poem || fragment.vibe_prompt || "No prompt captured.";
    this.modalMeta.innerHTML = `
      <span>${this.formatLongDate(new Date(fragment.timestamp * 1000))}</span>
      <span>${this.formatTime(fragment.timestamp)}</span>
      <span>${this.escapeHtml(fragment.location || "Unknown")}</span>
      <span>${fragment.generation_status === "ready" ? "Generated" : "Fragment"}</span>
    `;
    this.modal.classList.add("open");
    this.modal.setAttribute("aria-hidden", "false");
    this.tick();
  }

  closeModal() {
    this.modal.classList.remove("open");
    this.modal.setAttribute("aria-hidden", "true");
    // Dispose growth renderer to free WebGL resources
    if (this.growthRenderer) {
      this.growthRenderer.dispose();
      this.growthRenderer = null;
    }
  }

  async shareActiveFragment() {
    if (!this.activeFragment) return;
    const text = this.activeFragment.media?.share_text || this.activeFragment.vibe_prompt;
    if (navigator.share) {
      try {
        await navigator.share({
          title: this.activeFragment.media?.title || "EchoVibe 音频日记",
          text
        });
        return;
      } catch (err) {
        if (err.name === "AbortError") return;
      }
    }
    await navigator.clipboard?.writeText(text);
    this.notify("分享文案已复制", "可以粘贴到小红书或其他社媒。");
  }

  async downloadActiveFragment() {
    if (!this.activeFragment) return;
    const dataUrl = this.renderShareCard(this.activeFragment);
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `echovibe-${this.activeFragment.date_key || "journal"}.png`;
    link.click();
  }

  renderShareCard(fragment) {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 1600;
    const ctx = canvas.getContext("2d");
    const palette = this.getMediaPalette(fragment);

    const bg = ctx.createLinearGradient(0, 0, 1200, 1600);
    bg.addColorStop(0, palette[0]);
    bg.addColorStop(0.55, "#08090c");
    bg.addColorStop(1, palette[1]);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1200, 1600);

    this.drawOrb(ctx, 260, 300, 320, palette[0]);
    this.drawOrb(ctx, 940, 430, 280, palette[1]);
    this.drawOrb(ctx, 640, 1120, 420, palette[2]);

    ctx.fillStyle = "rgba(255,255,255,0.12)";
    this.roundRect(ctx, 120, 160, 960, 1280, 42);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 66px Outfit, sans-serif";
    this.wrapText(ctx, fragment.media?.title || "EchoVibe Sound Memory", 180, 300, 840, 78);
    ctx.font = "400 34px Noto Sans SC, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.78)";
    this.wrapText(ctx, fragment.media?.poem || fragment.vibe_prompt || "", 180, 540, 840, 52);
    ctx.font = "500 28px Outfit, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.58)";
    ctx.fillText(`${fragment.date_key || ""} · ${fragment.location || "Unknown"} · ${fragment.state_code}`, 180, 1320);
    ctx.fillText("EchoVibe", 180, 1376);

    return canvas.toDataURL("image/png");
  }

  drawOrb(ctx, x, y, radius, color) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, this.colorAlpha(color, 0.72));
    gradient.addColorStop(1, this.colorAlpha(color, 0));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  roundRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
  }

  wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    const chars = String(text).split("");
    let line = "";
    for (const char of chars) {
      const testLine = line + char;
      if (ctx.measureText(testLine).width > maxWidth && line) {
        ctx.fillText(line, x, y);
        line = char;
        y += lineHeight;
      } else {
        line = testLine;
      }
    }
    if (line) ctx.fillText(line, x, y);
  }

  async enableNotifications() {
    if (!("Notification" in window)) {
      this.notify("当前浏览器不支持通知", "仍可在日记页查看生成结果。");
      return;
    }
    const permission = await Notification.requestPermission();
    this.updateNotificationButton();
    if (permission === "granted") this.notify("提醒已开启", "日记生成完成时会收到浏览器通知。");
  }

  updateNotificationButton() {
    if (!this.btnNotify || !("Notification" in window)) return;
    this.btnNotify.classList.toggle("is-active", Notification.permission === "granted");
  }

  notify(title, body) {
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(title, { body });
      return;
    }
    console.log(`[Journal] ${title}: ${body}`);
  }

  tick() {
    if (navigator.vibrate) navigator.vibrate(12);
  }

  getMediaPalette(fragment) {
    return fragment.media?.palette || [
      fragment.visual_profile?.primary_hex || "#06b6d4",
      fragment.visual_profile?.secondary_hex || "#f59e0b",
      deriveTertiaryColor(fragment.visual_profile?.primary_hex || "#06b6d4")
    ];
  }

  stateTitle(state) {
    if (state === "ALERT") return "紧急声景";
    if (state === "AMBIENT") return "流动声景";
    return "安静声景";
  }

  colorAlpha(hex, alpha) {
    if (!hex || !hex.startsWith("#") || hex.length < 7) return `rgba(255,255,255,${alpha})`;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  formatTime(timestamp) {
    return new Date(timestamp * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  }

  formatLongDate(date) {
    return date.toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" });
  }

  getDateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  getMonthKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }

  escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
}

// 3. Document Listeners & Event Bindings
document.addEventListener("DOMContentLoaded", () => {
  const vState = new EchoVibeStateMachine();
  window.vState = vState; // expose to window for testing
  vState.init();
  window.EchoVibeImageProvider = {
    useQwen: () => vState.setImageProvider("qwen"),
    useGemini: () => vState.setImageProvider("gemini"),
    useAuto: () => vState.setImageProvider("auto"),
    current: () => fetch("/api/runtime-config").then((res) => res.json())
  };
  const journal = new EchoVibeJournal(vState.storage);
  window.journal = journal;
  journal.init();

  // Control Panel Collapse Toggle
  const controlPanel = document.getElementById("controlPanel");
  const panelToggle = document.getElementById("panelToggle");
  panelToggle.addEventListener("click", () => {
    controlPanel.classList.toggle("closed");
  });

  // State Switching Buttons Bindings
  document.querySelectorAll(".btn-state").forEach(button => {
    button.addEventListener("click", () => {
      const state = button.getAttribute("data-state");
      vState.transitionTo(state);
    });
  });

  // Edge cases Toggles Bindings
  document.getElementById("chkLowBattery").addEventListener("change", (e) => {
    vState.setLowBattery(e.target.checked);
  });
  document.getElementById("chkOffline").addEventListener("change", (e) => {
    vState.setOffline(e.target.checked);
  });
  document.getElementById("chkMicDenied").addEventListener("change", (e) => {
    vState.setMicDenied(e.target.checked);
  });

  // LIVE 模式开关绑定
  document.getElementById("chkLiveMode").addEventListener("change", (e) => {
    if (e.target.checked) {
      vState.enableLiveMode();
    } else {
      vState.disableLiveMode();
    }
  });

  // Recover permission from popup screen
  document.getElementById("btnRequestPermission").addEventListener("click", () => {
    document.getElementById("chkMicDenied").checked = false;
    vState.setMicDenied(false);
  });

  // Bottom Nav Bar click handling (Tabs)
  const tabRadar = document.getElementById("tabRadar");
  const tabJournal = document.getElementById("tabJournal");
  const journalDrawer = document.getElementById("journalDrawer");

  tabRadar.addEventListener("click", () => {
    tabRadar.classList.add("active");
    tabJournal.classList.remove("active");
    journal.close();
  });

  tabJournal.addEventListener("click", () => {
    tabJournal.classList.add("active");
    tabRadar.classList.remove("active");
    journal.open();
  });

  // Inject Shake animation rules dynamically into stylesheet
  const styleSheet = document.createElement("style");
  styleSheet.innerText = `
    @keyframes shakeEffect {
      0% { transform: scale(1.08) translate(0, 0); }
      10% { transform: scale(1.08) translate(-4px, 2px); }
      20% { transform: scale(1.08) translate(2px, -4px); }
      30% { transform: scale(1.08) translate(-2px, 4px); }
      40% { transform: scale(1.08) translate(4px, -2px); }
      50% { transform: scale(1.08) translate(-4px, -4px); }
      60% { transform: scale(1.08) translate(2px, 4px); }
      70% { transform: scale(1.08) translate(-4px, 2px); }
      80% { transform: scale(1.08) translate(4px, -4px); }
      90% { transform: scale(1.08) translate(-2px, 4px); }
      100% { transform: scale(1.08) translate(0, 0); }
    }
  `;
  document.head.appendChild(styleSheet);
});
