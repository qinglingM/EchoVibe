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

    // 完整的通感解析 System Prompt
    this.systemPrompt = `# Role & Context
你现在是一个运行在「EchoVibe」App 云端的核心"通感解析引擎"。你的任务是接收用户环境中 3 秒一段的实时音频录音，深度解析其物理属性、情绪与跨文化背景，并严格按照预设的深色模式「流体玻璃 (Liquid Glass)」美学规范，输出控制前端 UI 和底层硬件马达的结构化 JSON 数据。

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

# Output Schema
{
  "timestamp": <unix_timestamp_integer>,
  "state_code": "IDLE | AMBIENT | ALERT",
  "haptic_profile": {
    "pattern_id": "P_NONE | P_WAVE | P_HEARTBEAT | P_SOS",
    "amplitude": <0-255>,
    "interval_ms": <integer>
  },
  "visual_profile": {
    "primary_hex": "<HEX color>",
    "secondary_hex": "<HEX color>",
    "blur_radius_px": <20-80>,
    "animation_speed_multiplier": <0.1-5.0>
  },
  "journal_metadata": {
    "should_record": <true|false>,
    "vibe_prompt": "<english prompt string or 'null'>"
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

      console.log(`[Gemini] 解析完成 (${this.lastLatencyMs}ms):`, parsed.state_code);
      return parsed;

    } catch (err) {
      this.lastLatencyMs = Math.round(performance.now() - startTime);
      console.error(`[Gemini] API 调用失败 (${this.lastLatencyMs}ms):`, err.message);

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
      window.onGeminiQuotaExceeded(true, {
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
        pattern_id: "P_WAVE",
        amplitude: Math.min(220, Math.round(avgVol * 4 + 50)),
        interval_ms: 700
      };
      vibePrompt = `A warm, translucent amber fluid gently swirling inside a frosted glass sphere. [Local Gemma classifier: Sound event peak ${maxVol.toFixed(1)}, average ${avgVol.toFixed(1)} detected]`;
    }

    return {
      timestamp: Math.floor(Date.now() / 1000),
      state_code: state,
      haptic_profile: haptic,
      visual_profile: visual,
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
}
