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
          mimeType: cleanMime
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
    vp.blur_radius_px = Math.max(20, Math.min(80, vp.blur_radius_px || 50));
    vp.animation_speed_multiplier = Math.max(0.1, Math.min(5.0, vp.animation_speed_multiplier || 0.5));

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

    const { avgVol, maxVol } = localMetrics;
    let state = "IDLE";
    let visual = {
      primary_hex: "#4A5568",
      secondary_hex: "#718096",
      blur_radius_px: 70,
      animation_speed_multiplier: 0.6
    };
    let haptic = {
      pattern_id: "P_NONE",
      amplitude: 0,
      interval_ms: 0
    };
    let vibePrompt = "安静环境 · Gemma 本地声学引擎运行中";

    // 简易本地分类器规则：
    // 1. 峰值音量极高 (maxVol >= 50) -> 判定为 ALERT 危险警报（如拍手、尖叫、爆音）
    // 2. 峰值音量中等 (15 <= maxVol < 50) -> 判定为 AMBIENT 音乐或人声环境
    // 3. 峰值音量极低 (maxVol < 15) -> 保持 IDLE 平静
    if (maxVol >= 50) {
      state = "ALERT";
      visual = {
        primary_hex: "#FF3B30",
        secondary_hex: "#8A0404",
        blur_radius_px: 30,
        animation_speed_multiplier: 4.5
      };
      haptic = {
        pattern_id: "P_SOS",
        amplitude: 255,
        interval_ms: 60
      };
      vibePrompt = `A shattered dark crystal violently pulsating with sharp crimson and neon red light. [Local Gemma classifier: High volume peak ${maxVol.toFixed(1)} detected]`;
    } else if (maxVol >= 15) {
      state = "AMBIENT";
      visual = {
        primary_hex: "#F5A623",
        secondary_hex: "#D0021B",
        blur_radius_px: 60,
        animation_speed_multiplier: 0.8
      };
      haptic = {
        pattern_id: "P_WAVE",
        amplitude: Math.min(220, Math.round(avgVol * 4 + 50)),
        interval_ms: 700
      };
      vibePrompt = `A warm, translucent amber fluid gently swirling inside a frosted glass sphere. [Local Gemma classifier: Sound event peak ${maxVol.toFixed(1)} detected]`;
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
      _fallback: true,
      _fallback_status: status,
      _fallback_reason: reason
    };
  }
}
