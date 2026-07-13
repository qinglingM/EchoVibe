/* ==========================================================================
   EchoVibe — Gemini 通感解析引擎 (gemini.js)
   音频 → Gemini API → 结构化 JSON
   ========================================================================== */

class GeminiEngine {
  constructor() {
    this.apiKey = ECHOV_CONFIG.GEMINI_API_KEY;
    this.model = ECHOV_CONFIG.GEMINI_MODEL;
    this.endpoint = ECHOV_CONFIG.GEMINI_ENDPOINT;
    this.proxyEndpoint = ECHOV_CONFIG.GEMINI_PROXY_ENDPOINT || "/api/analyze-audio";
    this.timeoutMs = ECHOV_CONFIG.API_TIMEOUT_MS;
    this.lastLatencyMs = 0;
    this.requestSeq = 0;

    // 完整的通感解析 System Prompt
    this.systemPrompt = `# Role & Context
你现在是一个运行在「EchoVibe」App 云端的核心"通感解析引擎"。你的任务是接收用户环境中约 2 秒一段的实时音频录音，深度解析其物理属性、情绪与跨文化背景，并严格按照预设的深色模式「流体玻璃 (Liquid Glass)」美学规范，输出控制前端 UI 和底层硬件马达的结构化 JSON 数据。

# Visual & Aesthetic Constraints
- 基础背景：全局深色模式 (Dark Mode)，极简无边框设计。
- 材质表现：半透明发光流体 + 磨砂高斯模糊 (Glassmorphism)。
- 状态映射：
  - IDLE (平静)：极缓流动的浅灰/冷白色调，高透明度。色值范围：#3A3F47 ~ #718096。blur_radius_px: 60-80。animation_speed_multiplier: 0.2-0.6。
  - AMBIENT (环境)：随声音特征渐变的中等饱和度色彩（如宁静的青蓝、温暖的琥珀），带有水波纹律动。色值应饱和鲜明。blur_radius_px: 40-65。animation_speed_multiplier: 0.6-1.5。
  - ALERT (警报)：高对比度的暗红与高亮橙红交织，极速脉冲动效，毛玻璃呈现硬朗的高光边缘与破碎感。blur_radius_px: 20-35。animation_speed_multiplier: 3.0-5.0。

# Critical Rules
1. 你必须严格输出纯 JSON 格式。绝对不能包含任何 Markdown 格式符号（如 \`\`\`json）或任何额外解释文字。
2. 只输出一个 JSON 对象，不要输出数组或多个对象。
3. 仔细聆听音频内容。如果听到的是安静的室内环境（空调声、风扇声、键盘声等），必须返回 IDLE。
4. 只有在明确听到具有情绪价值或可感知变化的声音（音乐、自然声景、人群活动、清晰人声、讲话、拍手、持续物体声等）时，才返回 AMBIENT。
5. 只有在明确听到危险信号（警笛、尖叫、爆炸、地震警报等）时，才返回 ALERT。amplitude 必须为 255，interval_ms 必须小于 200。
6. vibe_prompt 必须是纯英文，用于生成视觉艺术图像，要有画面感和情绪感。IDLE 状态下 vibe_prompt 应为 "null"。
7. emotional_profile.mood_keywords、emotional_profile.display_mood_words、journal.title、journal.description 必须来自当前这段音频的真实检测结果，不要复用 Calm Room、Living Sound Color、calm、soft 这类固定占位词。
8. display_mood_words 是前台唯一展示的情绪词，必须由你聆听音频后生成。它不是坐标标签，也不能从固定词表里选。输出 2-3 个短英文感官词，描述声音的质地、运动、距离、压力或氛围。禁止使用 calm、soft、cool、warm、sparse、dense、ambient、energetic、lively、sharp、loud、close、crowded、urgent 这类通用轴标签。

# Output Schema
{
  "timestamp": <unix_timestamp_integer>,
  "sound_identity": {
    "sound_label": "<likely sound source>",
    "sound_category": "<ambient|animal|human|music|nature|alert|object>",
    "confidence": <0.0-1.0>
  },
  "state": {
    "state_code": "IDLE | ACTIVE | ALERT",
    "attention_level": "LOW | MEDIUM | HIGH | CRITICAL"
  },
  "state_code": "IDLE | AMBIENT | ALERT",
  "haptic_profile": {
    "pattern_id": "P_NONE | P_TAP | P_SOFT | P_WAVE | P_HEARTBEAT | P_SOS",
    "amplitude": <0-255>,
    "interval_ms": <integer>
  },
  "visual_profile": {
    "color": {
      "temperature": "warm | neutral | cool | hot",
      "primary_hex": "<HEX color>",
      "secondary_hex": "<HEX color>",
      "accent_hex": "<HEX color>",
      "palette": ["<HEX>", "<HEX>", "<HEX>", "<HEX>"]
    },
    "material": {
      "style_id": "soft_warm_glow",
      "transparency": <0.0-1.0>,
      "blur_radius": <20-80>,
      "texture": "<texture description>",
      "edge_quality": "<rounded_soft|sharp_luminous>",
      "surface": "liquid_glass_diffusion"
    },
    "shape": {
      "shape_family": ["flow", "cocoon"],
      "shape_complexity": <0.0-1.0>,
      "symmetry": <0.0-1.0>,
      "center_of_mass": "center | distributed",
      "expansion_level": <0.0-1.0>,
      "random_seed": <integer>
    },
    "motion": {
      "speed": <0.05-5.0>,
      "movement": "<slow_gentle_pulse|breathing_flow|rapid_warning_pulse>",
      "flow_direction": "<inward_outward|upward_drift>",
      "pulse_intensity": <0.0-1.0>
    },
    "particles": {
      "density": <0.0-1.0>,
      "size": "<small|fine_shards>",
      "brightness": <0.0-1.0>,
      "movement": "<slow_float|lively_float>"
    },
    "composition": {
      "layout": "<center_focused|spacious_field>",
      "space": "<intimate|open>",
      "visual_weight": "<short visual weight phrase>"
    },
    "primary_hex": "<HEX compatibility alias>",
    "secondary_hex": "<HEX compatibility alias>",
    "palette": ["<HEX>", "<HEX>", "<HEX>", "<HEX>"],
    "blur_radius_px": <20-80>,
    "animation_speed_multiplier": <0.1-5.0>
  },
  "sound_profile": {
    "energy": <0.0-1.0>,
    "brightness": <0.0-1.0>,
    "bass_intensity": <0.0-1.0>,
    "mid_presence": <0.0-1.0>,
    "treble_intensity": <0.0-1.0>,
    "rhythm_density": <0.0-1.0>,
    "dynamic_contrast": <0.0-1.0>
  },
  "emotional_profile": {
    "warmth": <0.0-1.0>,
    "energy": <0.0-1.0>,
    "softness": <0.0-1.0>,
    "intimacy": <0.0-1.0>,
    "density": <0.0-1.0>,
    "mood_keywords": ["<machine-axis-word>", "<machine-axis-word>"],
    "display_mood_words": ["<sensory-ui-word>", "<sensory-ui-word>"]
  },
  "journal": {
    "should_record": <true|false>,
    "title": "<title or null>",
    "description": "<description or null>"
  },
  "journal_metadata": {
    "should_record": <true|false>,
    "vibe_prompt": "<english prompt string or 'null'>"
  },
  "generation": {
    "style_lock": "soft_warm_glow",
    "variation_mode": "controlled_random",
    "avoid": ["sphere", "orb", "ellipse_boundary", "circular_ring", "frame", "border", "rounded_rectangle", "card", "panel", "container_outline", "literal_object", "animal_shape", "text", "icon"],
    "visual_prompt": "<final prompt generated from the JSON>"
  }
}`;
  }

  /**
   * 发送音频到 Gemini API 并返回解析后的 JSON
   * @param {string} base64Audio - Base64 编码的音频数据
   * @param {string} mimeType - 音频 MIME 类型 (如 "audio/webm")
   * @returns {Promise<object>} 解析后的 Gemini JSON 响应
   */
  async analyzeAudio(base64Audio, mimeType, localMetrics = { avgVol: 0, maxVol: 0 }) {
    // 清理 mimeType：去除 codecs 参数（API 不接受）
    const cleanMime = mimeType.split(";")[0];

    const startTime = performance.now();
    const requestId = `sound-${++this.requestSeq}`;
    const runtimeConfig = window.echoVibeRuntimeConfig || {};
    const configuredProvider = runtimeConfig.ai_provider || "server-selected";
    const configuredModel = configuredProvider === "QWEN"
      ? runtimeConfig.qwen_model
      : (configuredProvider === "GEMINI" ? runtimeConfig.gemini_model : "server-selected");

    console.info(`[EchoVibe Test][SoundModel][START] ${requestId}`, {
      provider: configuredProvider,
      model: configuredModel,
      endpoint: this.proxyEndpoint,
      mimeType: cleanMime,
      audioBase64Length: base64Audio.length,
      localMetrics
    });

    try {
      // 前端只请求自己的代理服务；Gemini API key 保留在服务端
      const response = await this._fetchWithTimeout(this.proxyEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audio: base64Audio,
          mimeType: cleanMime,
          localMetrics
        })
      }, this.timeoutMs);

      this.lastLatencyMs = Math.round(performance.now() - startTime);

      if (!response.ok) {
        const errorText = await response.text();
        const errorSummary = this._extractErrorSummary(errorText);
        const apiError = new Error(`API ${response.status}: ${errorSummary}`);
        apiError.status = response.status;
        apiError.reason = errorSummary;
        throw apiError;
      }

      const parsed = await response.json();

      // 校验必要字段
      this._validateResponse(parsed);

      console.info(`[EchoVibe Test][SoundModel][END] ${requestId}`, {
        provider: parsed._provider || parsed._fallback_status || runtimeConfig.ai_provider || "LOCAL",
        fallback: Boolean(parsed._fallback),
        state: parsed.state_code,
        soundLabel: parsed.sound_identity?.sound_label,
        latencyMs: this.lastLatencyMs,
        serverRequestId: parsed._request_id || null
      });
      console.log(`[SoundModel] 解析完成 (${this.lastLatencyMs}ms):`, parsed.state_code);
      return parsed;

    } catch (err) {
      this.lastLatencyMs = Math.round(performance.now() - startTime);
      console.error(`[EchoVibe Test][SoundModel][ERROR] ${requestId}`, {
        message: err.message,
        latencyMs: this.lastLatencyMs
      });
      console.error(`[SoundModel] API 调用失败 (${this.lastLatencyMs}ms):`, err.message);

      // 超时、网络错误或 API 限制 → 返回本地基于音量调度的降级响应（模拟本地 Gemma 行为）
      return this._fallbackResponse(err.message, localMetrics, err.status || null, err.reason || "");
    }
  }

  analyzeLocal(localMetrics = { avgVol: 0, maxVol: 0 }, reason = "local feature engine") {
    this.lastLatencyMs = 0;
    return this._buildLocalResponse(localMetrics, reason);
  }

  /**
   * 带超时控制的 fetch
   */
  _fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    return fetch(url, {
      ...options,
      signal: controller.signal
    }).catch((err) => {
      if (err.name === "AbortError") {
        throw new Error(`API 超时 (>${timeoutMs}ms)`);
      }
      throw err;
    }).finally(() => {
      clearTimeout(timeoutId);
    });
  }

  /**
   * 内部：提取 Google API 返回的错误摘要，避免 UI 误报固定 429
   */
  _extractErrorSummary(errorText) {
    try {
      const parsed = JSON.parse(errorText);
      const error = parsed.error || parsed;
      const status = error.status ? `${error.status}: ` : "";
      const message = error.message || errorText;
      return `${status}${message}`.replace(/\s+/g, " ").trim().substring(0, 220);
    } catch (e) {
      return (errorText || "Unknown error").replace(/\s+/g, " ").trim().substring(0, 220);
    }
  }

  /**
   * 从 Gemini 返回的文本中提取纯 JSON
   * 处理可能的 ```json ... ``` 包裹
   */
  _extractJSON(text) {
    let cleaned = text.trim();

    // 去除 markdown code block 包裹
    if (cleaned.startsWith("```")) {
      cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
    }

    return JSON.parse(cleaned);
  }

  /**
   * 校验响应 JSON 的关键字段是否存在且合法
   */
  _validateResponse(data) {
    const validStates = ["IDLE", "AMBIENT", "ALERT"];
    if (!validStates.includes(data.state_code)) {
      throw new Error(`无效 state_code: ${data.state_code}`);
    }

    if (!data.visual_profile || !data.haptic_profile || !data.journal_metadata) {
      throw new Error("响应缺少必要字段");
    }

    // 范围校验
    const vp = data.visual_profile;
    if (!Array.isArray(vp.palette) || vp.palette.length < 4) {
      vp.palette = [
        vp.primary_hex || "#06B6D4",
        vp.secondary_hex || "#F59E0B",
        "#EC4899",
        "#7C3AED"
      ];
    }
    vp.primary_hex = vp.primary_hex || vp.palette[0];
    vp.secondary_hex = vp.secondary_hex || vp.palette[1];
    vp.blur_radius_px = Math.max(20, Math.min(80, vp.blur_radius_px || 50));
    vp.animation_speed_multiplier = Math.max(0.1, Math.min(5.0, vp.animation_speed_multiplier || 0.5));
    vp.pulse_intensity = Math.max(0, Math.min(1, vp.pulse_intensity ?? 0.35));
    vp.shape_complexity = Math.max(0, Math.min(1, vp.shape_complexity ?? 0.35));

    if (!data.sound_profile) {
      data.sound_profile = {
        energy: 0.25,
        brightness: 0.25,
        bass_intensity: 0.2,
        rhythm_density: 0.2,
        dynamic_contrast: 0.2,
        mood: data.state_code === "ALERT" ? "urgent" : (data.state_code === "AMBIENT" ? "lively" : "calm")
      };
    }

    const hp = data.haptic_profile;
    hp.amplitude = Math.max(0, Math.min(255, hp.amplitude || 0));

    // 确保 timestamp 存在
    if (!data.timestamp) {
      data.timestamp = Math.floor(Date.now() / 1000);
    }
  }

  /**
   * 本地降级响应（当 API 不可用时使用）
   * 核心功能：当云端不可用时，利用传入的本地麦克风物理音量（avgVol / maxVol）进行规则分类，
   * 模拟本地 Gemma 极轻量边缘模型对环境声音的安全等级判定。
   */
  _fallbackResponse(reason, localMetrics = { avgVol: 0, maxVol: 0 }, status = null, summary = "") {
    console.warn(`[Gemma Local] 云端 API 异常 (${reason})，触发本地声学分类。`);

    // 触发全局警告条显示
    window.geminiQuotaExceeded = true;
    if (typeof window.onGeminiQuotaExceeded === "function") {
      const runtimeConfig = window.echoVibeRuntimeConfig || {};
      window.onGeminiQuotaExceeded(true, {
        provider: runtimeConfig.ai_provider || "声音模型",
        status,
        reason: summary || reason
      });
    }

    return {
      ...this._buildLocalResponse(localMetrics, reason),
      _fallback: true,
      _fallback_status: status,
      _fallback_reason: reason
    };
  }

  _buildLocalResponse(localMetrics = { avgVol: 0, maxVol: 0 }, reason = "local feature engine") {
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
    const palette = this._paletteFromMetrics(localMetrics);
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
    let haptic = {
      pattern_id: "P_NONE",
      amplitude: 0,
      interval_ms: 0
    };
    let vibePrompt = "安静环境 · Gemma 本地声学引擎运行中";

    // 简易本地分类器规则：
    // 浏览器麦克风的 RMS 音量通常偏低，因此阈值需要按相对保守的实时 UI 反馈尺度设置。
    // 1. 峰值/持续音量明显较高 -> ALERT
    // 2. 峰值、平均音量或突增量有可感知变化 -> AMBIENT
    // 3. 低于环境变化阈值 -> IDLE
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
      haptic = {
        pattern_id: "P_SOS",
        amplitude: 255,
        interval_ms: 60
      };
      vibePrompt = `A shattered dark crystal violently pulsating with sharp crimson and neon red light. [Local Gemma classifier: High volume peak ${maxVol.toFixed(1)}, average ${avgVol.toFixed(1)} detected]`;
    } else if (maxVol >= 3.2 || avgVol >= 1.6 || burstVol >= 1.8 || vividness >= 0.11) {
      state = "AMBIENT";
      visual = {
        primary_hex: palette[0],
        secondary_hex: palette[1],
        palette,
        blur_radius_px: Math.round(66 - Math.min(1, vividness) * 34),
        animation_speed_multiplier: 0.9 + Math.min(1, vividness) * 3.1,
        pulse_intensity: Math.min(1, 0.26 + vividness * 0.92),
        shape_complexity: Math.min(1, 0.32 + brightness * 0.42 + rhythmDensity * 0.46)
      };
      haptic = {
        pattern_id: "P_WAVE",
        amplitude: Math.min(220, Math.round(avgVol * 4 + 50)),
        interval_ms: 700
      };
      vibePrompt = `A warm, translucent amber fluid gently swirling inside a frosted glass sphere. [Local Gemma classifier: Sound event peak ${maxVol.toFixed(1)}, average ${avgVol.toFixed(1)} detected]`;
    }

    const emotional = this._emotionalFromMetrics(localMetrics, state);
    const shapeFamily = state === "ALERT"
      ? ["shard", "flare", "crack"]
      : emotional.softness > 0.7 && emotional.intimacy > 0.62
        ? ["cocoon", "fold", "veil"]
        : emotional.energy < 0.34 && emotional.softness > 0.58
          ? ["flow", "veil", "mist"]
          : ["flow", "ribbon", "fold"];
    const nestedVisual = {
      color: {
        temperature: emotional.warmth > 0.66 ? "warm" : emotional.warmth < 0.36 ? "cool" : "neutral",
        primary_hex: visual.primary_hex,
        secondary_hex: visual.secondary_hex,
        accent_hex: visual.palette?.[2] || "#EC4899",
        palette: visual.palette
      },
      material: {
        style_id: "soft_warm_glow",
        transparency: 0.9,
        blur_radius: visual.blur_radius_px,
        texture: emotional.softness > 0.62 ? "soft_translucent_silk" : "crisp_liquid_glass",
        edge_quality: emotional.softness > 0.62 ? "rounded_soft" : "sharp_luminous",
        surface: "liquid_glass_diffusion"
      },
      shape: {
        shape_family: shapeFamily,
        shape_complexity: visual.shape_complexity,
        symmetry: Math.max(0, Math.min(1, emotional.softness * 0.45 + emotional.intimacy * 0.25)),
        center_of_mass: emotional.intimacy > 0.52 ? "center" : "distributed",
        expansion_level: state === "ALERT" ? 0.88 : Math.max(0, Math.min(1, 0.16 + emotional.energy * 0.54 + (1 - emotional.intimacy) * 0.18)),
        random_seed: Math.floor(10000 + Math.random() * 89999)
      },
      motion: {
        speed: visual.animation_speed_multiplier,
        movement: state === "ALERT" ? "rapid_warning_pulse" : emotional.energy < 0.34 ? "slow_gentle_pulse" : "breathing_flow",
        flow_direction: emotional.intimacy > 0.55 ? "inward_outward" : "upward_drift",
        pulse_intensity: visual.pulse_intensity
      },
      particles: {
        density: Math.max(0.08, emotional.density),
        size: emotional.softness > 0.58 ? "small" : "fine_shards",
        brightness: Math.max(0, Math.min(1, 0.22 + emotional.energy * 0.4 + emotional.warmth * 0.12)),
        movement: emotional.energy > 0.55 ? "lively_float" : "slow_float"
      },
      composition: {
        layout: emotional.intimacy > 0.55 ? "center_focused" : "spacious_field",
        space: emotional.intimacy > 0.55 ? "intimate" : "open",
        visual_weight: state === "ALERT" ? "sharp_urgent_bloom" : "soft_center_glow"
      },
      ...visual
    };
    const response = {
      timestamp: Math.floor(Date.now() / 1000),
      sound_identity: {
        sound_label: state === "IDLE" ? "quiet room" : state === "ALERT" ? "sharp alert sound" : "environmental sound",
        sound_category: state === "ALERT" ? "alert" : "ambient",
        confidence: state === "IDLE" ? 0.78 : 0.56
      },
      state: {
        state_code: state === "AMBIENT" ? "ACTIVE" : state,
        attention_level: state === "ALERT" ? "CRITICAL" : state === "AMBIENT" ? "MEDIUM" : "LOW"
      },
      state_code: state,
      haptic_profile: haptic,
      visual_profile: nestedVisual,
      emotional_profile: emotional,
      journal_metadata: {
        should_record: state !== "IDLE", // 仅在有事件时记录碎片
        vibe_prompt: vibePrompt
      },
      sound_profile: {
        energy: Math.min(1, energy || maxVol / 34),
        brightness,
        bass_intensity: bassIntensity,
        mid_presence: midPresence,
        treble_intensity: trebleIntensity,
        rhythm_density: rhythmDensity,
        dynamic_contrast: dynamicContrast,
        mood: state === "ALERT" ? "urgent" : this._moodFromMetrics(localMetrics)
      }
    };
    response.journal = {
      should_record: state !== "IDLE",
      title: state === "ALERT" ? "Sharp Warning Pulse" : null,
      description: state === "ALERT" ? "A sudden sharp presence pushes through the room with urgent heat." : null
    };
    response.journal_card = response.journal.title ? {
      title: response.journal.title,
      description: response.journal.description
    } : null;
    response.generation = {
      style_lock: "soft_warm_glow",
      variation_mode: "controlled_random",
      avoid: ["sphere", "orb", "literal_object", "animal_shape", "text", "icon"],
      visual_prompt: this._buildVisualPrompt(response)
    };
    if (state !== "IDLE") response.journal_metadata.vibe_prompt = response.generation.visual_prompt;
    return response;
  }

  _buildVisualPrompt(data) {
    const identity = data.sound_identity?.sound_label || "sound";
    const emotional = data.emotional_profile || {};
    const visual = data.visual_profile || {};
    const color = visual.color || {};
    const shape = visual.shape || {};
    const material = visual.material || {};
    const particles = visual.particles || {};
    const generation = data.generation || {};

    const levelText = (val, high = "high", mid = "medium", low = "low") => {
      if (val >= 0.78) return `extremely ${high}`;
      if (val >= 0.62) return `very ${high}`;
      if (val >= 0.38) return mid;
      return low;
    };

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

  _paletteFromMetrics(metrics = {}) {
    const bass = metrics.bassIntensity || 0;
    const mid = metrics.midPresence || 0;
    const treble = metrics.trebleIntensity || 0;
    const bright = metrics.brightness || 0;
    const rhythm = metrics.rhythmDensity || 0;
    const contrast = metrics.dynamicContrast || 0;

    if (bass > 0.45 && treble > 0.35) return ["#7C3AED", "#06B6D4", "#FACC15", "#EC4899"];
    if (bass > 0.5) return ["#312E81", "#BE123C", "#F97316", "#A21CAF"];
    if (treble > 0.5 || bright > 0.5) return ["#22D3EE", "#A3E635", "#FDE047", "#F0FDFA"];
    if (rhythm > 0.45 || contrast > 0.38) return ["#EC4899", "#F97316", "#FACC15", "#14B8A6"];
    if (mid > 0.38) return ["#F59E0B", "#EF4444", "#FB7185", "#06B6D4"];
    return ["#06B6D4", "#3B82F6", "#8B5CF6", "#10B981"];
  }

  _moodFromMetrics(metrics = {}) {
    if ((metrics.rhythmDensity || 0) > 0.55) return "kinetic";
    if ((metrics.bassIntensity || 0) > 0.48) return "deep";
    if ((metrics.brightness || 0) > 0.5) return "bright";
    if ((metrics.dynamicContrast || 0) > 0.42) return "volatile";
    return "fluid";
  }

  // 声学特征 → 五维情绪的本地近似换算（与 server.js deriveEmotionalFromMetrics 保持一致）
  // v1 占位实现：系数为经验值，待真实录音标定后与服务端同步调整
  _emotionalFromMetrics(metrics = {}, stateCode = "IDLE") {
    const c01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
    const energy = c01(metrics.energy);
    const bass = c01(metrics.bassIntensity);
    const mid = c01(metrics.midPresence);
    const treble = c01(metrics.trebleIntensity);
    const rhythm = c01(metrics.rhythmDensity);
    const contrast = c01(metrics.dynamicContrast);

    const warmth = c01(0.35 + mid * 0.55 + bass * 0.2 - treble * 0.25);
    const energyDim = c01(energy * 0.6 + rhythm * 0.4);
    const softness = c01(0.85 - contrast * 0.5 - treble * 0.35);
    const intimacy = c01(0.75 - energy * 0.45 - rhythm * 0.25);
    const density = c01(rhythm * 0.5 + ((bass + mid + treble) / 3) * 0.5);

    const dims = stateCode === "ALERT"
      ? { warmth: Math.min(warmth, 0.25), energy: Math.max(energyDim, 0.85), softness: Math.min(softness, 0.15), intimacy, density: Math.max(density, 0.6) }
      : { warmth, energy: energyDim, softness, intimacy, density };

    const words = [];
    if (stateCode === "ALERT") {
      words.push("urgent", "sharp", "loud");
    } else {
      if (dims.warmth > 0.6) words.push("warm");
      else if (dims.warmth < 0.35) words.push("cool");
      if (dims.energy > 0.6) words.push("lively");
      else if (dims.energy < 0.3) words.push("calm");
      if (dims.softness > 0.65) words.push("soft");
      else if (dims.softness < 0.35) words.push("sharp");
      if (dims.intimacy > 0.65) words.push("close");
      if (dims.density > 0.6) words.push("crowded");
      else if (dims.density < 0.25) words.push("sparse");
    }
    return { ...dims, mood_keywords: words.slice(0, 4).length ? words.slice(0, 4) : ["ambient"] };
  }
}
