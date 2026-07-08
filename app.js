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
    this.liveLevel = 0;
    this.liveSpectrum = [];
    this.lastLiveLevelAt = 0;
    this.micStatusLabel = "未启动";

    // UI Elements
    this.appContainer = document.getElementById("appContainer");
    this.glassLens = document.getElementById("glassLens");
    this.glassLensWrapper = document.getElementById("glassLensWrapper");
    this.soundStateTag = document.getElementById("soundStateTag");
    this.soundSentiment = document.getElementById("soundSentiment");
    this.soundDescription = document.getElementById("soundDescription");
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
  }

  init() {
    // 初始化 LIVE 模式模块
    this.gemini = new GeminiEngine();
    this.mic = new MicrophoneCapture();
    this.storage = new VibeStorage();
    this.storage.init();

    // 全局回调：当 Gemini API 异常导致降级时，显示真实错误信息
    window.onGeminiQuotaExceeded = (exceeded, detail = {}) => {
      if (this.quotaWarning) {
        if (exceeded) {
          if (this.apiWarningText) {
            const statusText = detail.status ? `API ${detail.status}` : "API 异常";
            const reasonText = this._formatApiErrorReason(detail.reason || "");
            this.apiWarningText.innerText = `⚠️ Gemini ${statusText}${reasonText}。已自动激活本地 Gemma 实时声学模拟。`;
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

    if (reason.includes("User location is not supported")) {
      return "：当前网络出口地区不支持 Gemini API";
    }

    if (reason.includes("FAILED_PRECONDITION")) {
      return `：${reason.replace("FAILED_PRECONDITION:", "").trim().substring(0, 80)}`;
    }

    return `：${reason.substring(0, 100)}`;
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

    // 精准绑定：所有视觉参数直接从 Gemini JSON visual_profile 派生
    let blurRadius = data.visual_profile.blur_radius_px;
    let primaryColor = data.visual_profile.primary_hex;
    let secondaryColor = data.visual_profile.secondary_hex;
    let speedMultiplier = data.visual_profile.animation_speed_multiplier;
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
    this.appContainer.style.setProperty("--blob-speed", `${16 / speedMultiplier}s`); // ← animation_speed_multiplier
    this.appContainer.style.setProperty("--blob-opacity", blobOpacity);
    this.appContainer.style.setProperty("--glass-scale", stateName === "ALERT" ? "1.08" : "1.0");

    // 更新文字内容 & 状态标签色（色值与 primary_hex 联动）
    this.soundStateTag.innerText = data.state_code;
    this.soundStateTag.style.color = stateName === "ALERT" ? "#FF3B30" : (stateName === "AMBIENT" ? "#F5A623" : "var(--text-secondary)");

    if (stateName === "IDLE") {
      this.soundSentiment.innerText = "CALM ROOM";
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

    // 直接从 API JSON 提取视觉参数
    let blurRadius = apiData.visual_profile.blur_radius_px;
    let primaryColor = apiData.visual_profile.primary_hex;
    let secondaryColor = apiData.visual_profile.secondary_hex;
    let speedMultiplier = apiData.visual_profile.animation_speed_multiplier;
    let tertiaryColor = deriveTertiaryColor(primaryColor);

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
    this.appContainer.style.setProperty("--blob-speed", `${16 / speedMultiplier}s`);
    this.appContainer.style.setProperty("--blob-opacity", blobOpacity);
    this.appContainer.style.setProperty("--glass-scale", stateName === "ALERT" ? "1.08" : "1.0");

    // 更新文字——LIVE 模式使用 vibe_prompt 作为描述
    this.soundStateTag.innerText = apiData.state_code;
    this.soundStateTag.style.color = stateName === "ALERT" ? "#FF3B30" : (stateName === "AMBIENT" ? "#F5A623" : "var(--text-secondary)");

    const prompt = apiData.journal_metadata?.vibe_prompt || "";

    if (stateName === "IDLE") {
      this.soundSentiment.innerText = "CALM ROOM";
      this.soundDescription.innerText = prompt === "null" ? "安静环境 · Gemini 实时解析中" : prompt.substring(0, 40);
      this.alertCard.classList.remove("active");
    } else if (stateName === "AMBIENT") {
      this.soundSentiment.innerText = "LIVE VIBE";
      this.soundDescription.innerText = prompt.substring(0, 50) || "环境音分析中...";
      this.alertCard.classList.remove("active");
    } else if (stateName === "ALERT") {
      this.soundSentiment.innerText = "紧急警报";
      this.soundDescription.innerText = prompt.substring(0, 50) || "危险声音已检测！";
      document.getElementById("alertTitle").innerText = "紧急警报";
      document.getElementById("alertSubtitle").innerText = prompt.substring(0, 80) || "检测到危险声音，请立即采取行动！";
      this.alertCard.classList.add("active");
    }

    this.triggerHapticSimulation(apiData.haptic_profile);
    this.updateJsonInspector(apiData);

    this.monColor1.innerText = primaryColor;
    this.monColor2.innerText = secondaryColor;
    this.monBlur.innerText = `${blurRadius}px`;
    this.monSpeed.innerText = `${speedMultiplier}x`;
    this.monHaptic.innerText = `${apiData.haptic_profile.amplitude} / 255 (${apiData.haptic_profile.pattern_id})`;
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
    this.monLatency.innerText = "⏳ 请求中...";
    this.monLatency.style.color = "var(--text-secondary)";

    try {
      const result = await this.gemini.analyzeAudio(base64Audio, mimeType, localMetrics);

      // 更新延迟监控
      this.monLatency.innerText = `${this.gemini.lastLatencyMs} ms`;

      if (result._fallback) {
        this.monLatency.innerText += " (本地降级)";
        this.monLatency.style.color = "#f59e0b"; // Amber warning for fallback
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
        const saved = await this.storage.saveVibeFragment(result);
        if (saved) {
          this.monFragments.innerText = `${this.storage.todayCount} / ${this.storage.MAX_DAILY_FRAGMENTS}`;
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
    this.lastLiveLevelAt = performance.now();

    const levelText = Math.round(this.liveLevel).toString().padStart(2, "0");
    if (this.monMicStatus && this.micStatusLabel !== "未启动") {
      this.monMicStatus.innerText = `${this.micStatusLabel} · 音量 ${levelText}`;
    }

    this._applyLiveAudioVisual(this.liveLevel);
  }

  _applyLiveAudioVisual(level) {
    if (this.isLowBattery) return;

    const normalized = Math.min(1, level / 55);
    const baseScale = this.currentState === "ALERT" ? 1.08 : 1;
    const pulseScale = 1 + normalized * 0.1;
    const dotColor = level >= 45 ? "#ff4d4d" : (level >= 14 ? "#f59e0b" : "#10b981");
    const glowSize = 8 + normalized * 18;

    this.appContainer.style.setProperty("--haptic-pulse-scale", pulseScale.toFixed(3));
    this.appContainer.style.setProperty("--glass-scale", (baseScale + normalized * 0.035).toFixed(3));

    if (this.micDot) {
      this.micDot.style.backgroundColor = dotColor;
      this.micDot.style.boxShadow = `0 0 ${glowSize.toFixed(0)}px ${dotColor}`;
    }

    if (level > 10 && this.currentState !== "ALERT") {
      this.hapticContainer.classList.add("haptic-active");
      this.appContainer.style.setProperty("--haptic-color", `rgba(16, 185, 129, ${0.18 + normalized * 0.3})`);
      this.appContainer.style.setProperty("--haptic-speed", `${Math.max(650, 1700 - normalized * 850)}ms`);
    } else if (this.currentState === "IDLE") {
      this.hapticContainer.classList.remove("haptic-active");
    }
  }

  // Simulate Haptic Pulses visually and via CSS shake
  triggerHapticSimulation(hapticProfile) {
    // Clear previous timers
    if (this.hapticTimer) {
      clearInterval(this.hapticTimer);
      this.hapticTimer = null;
    }
    this.hapticContainer.classList.remove("haptic-active");
    this.glassLens.style.animation = "morphLens 18s infinite ease-in-out alternate"; // reset to standard flow

    const amplitude = hapticProfile.amplitude;
    const interval = hapticProfile.interval_ms;

    if (amplitude === 0 || this.isLowBattery) {
      // No haptics in IDLE or Battery Saver
      this.appContainer.style.setProperty("--haptic-pulse-scale", 1);
      return;
    }

    // Activate haptic ripple wave rings
    this.hapticContainer.classList.add("haptic-active");
    this.appContainer.style.setProperty("--haptic-speed", `${interval * 3}ms`);

    let ringColor = "rgba(255, 255, 255, 0.15)";
    if (this.currentState === "AMBIENT") {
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
          this.glassLensWrapper.style.animation = "none";
        }, 100);
      } else {
        // Soft heave for music
        this.glassLensWrapper.style.transform = "scale(1.03)";
        setTimeout(() => {
          this.glassLensWrapper.style.transform = "scale(1.0)";
        }, 200);
      }
    }, interval);
  }

  // Update visual code inspector with syntax highlights
  updateJsonInspector(data) {
    let cleanData = { ...data };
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
          const bandLevel = this.liveSpectrum[index] ?? Math.min(1, this.liveLevel / 55);
          const levelBoost = Math.min(1, this.liveLevel / 45);
          const liveHeight = 3 + Math.max(bandLevel, levelBoost * 0.35) * 21;
          bar.style.height = `${Math.max(3, Math.min(24, liveHeight))}px`;

          if (this.liveLevel >= 45) {
            bar.style.backgroundColor = "#ff4d4d";
          } else if (this.liveLevel >= 14) {
            bar.style.backgroundColor = "#f59e0b";
          } else {
            bar.style.backgroundColor = "#10b981";
          }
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

// 3. Document Listeners & Event Bindings
document.addEventListener("DOMContentLoaded", () => {
  const vState = new EchoVibeStateMachine();
  window.vState = vState; // expose to window for testing
  vState.init();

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
    journalDrawer.classList.remove("open");
  });

  tabJournal.addEventListener("click", () => {
    tabJournal.classList.add("active");
    tabRadar.classList.remove("active");
    journalDrawer.classList.add("open");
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
