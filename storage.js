/* ==========================================================================
   EchoVibe — Firebase 数据存储模块 (storage.js)
   情绪碎片 → Firestore /daily_vibes 集合
   ========================================================================== */

class VibeStorage {
  constructor() {
    this.db = null;
    this.isInitialized = false;
    this.serverAvailable = true;
    this.todayCount = 0;
    this.MAX_DAILY_FRAGMENTS = 5;
  }

  /**
   * 初始化 Firebase。如果 config 是占位，则静默跳过。
   */
  init() {
    const config = ECHOV_CONFIG.FIREBASE;

    // 检查是否为占位配置
    if (!config.apiKey || config.apiKey === "YOUR_FIREBASE_API_KEY") {
      console.warn("[Storage] Firebase 配置为占位，数据存储已禁用。请在 config.js 中填入真实配置。");
      this.isInitialized = false;
      return;
    }

    try {
      // 检查 Firebase SDK 是否已加载
      if (typeof firebase === "undefined") {
        console.warn("[Storage] Firebase SDK 未加载，数据存储已禁用。");
        this.isInitialized = false;
        return;
      }

      // 防止重复初始化
      if (!firebase.apps.length) {
        firebase.initializeApp(config);
        if (typeof firebase.analytics === "function") {
          firebase.analytics();
          console.log("[Storage] Firebase Analytics 已初始化");
        }
      }

      this.db = firebase.firestore();
      this.isInitialized = true;
      console.log("[Storage] Firebase Firestore 已初始化");

      // 加载今日已入库碎片数量
      this._loadTodayCount();

    } catch (err) {
      console.error("[Storage] Firebase 初始化失败:", err);
      this.isInitialized = false;
    }
  }

  /**
   * 保存一条情绪碎片到 Firestore
   * @param {object} geminiData - Gemini API 返回的完整 JSON
   * @param {string} location - 当前地理位置标签（如 "Paris, France"）
   * @returns {Promise<boolean>} 是否成功写入
   */
  async saveVibeFragment(geminiData, location = "Unknown") {
    const serverSaved = await this._saveVibeFragmentToServer(geminiData, location);
    if (serverSaved !== null) return serverSaved;

    // 如果 Firebase 未初始化或不应记录，直接跳过
    if (!this.isInitialized || !this.db) {
      console.log("[Storage] Firebase 未配置，跳过存储。碎片数据:", geminiData.journal_metadata?.vibe_prompt);
      return false;
    }

    if (!geminiData.journal_metadata?.should_record) {
      return false;
    }

    // 检查当日上限
    if (this.todayCount >= this.MAX_DAILY_FRAGMENTS) {
      console.log(`[Storage] 今日碎片已达上限 (${this.MAX_DAILY_FRAGMENTS}/${this.MAX_DAILY_FRAGMENTS})，跳过。`);
      return false;
    }

    try {
      const doc = {
        timestamp: geminiData.timestamp || Math.floor(Date.now() / 1000),
        state_code: geminiData.state_code,
        vibe_prompt: geminiData.journal_metadata.vibe_prompt,
        emotion_tag: this._deriveEmotionTag(geminiData),
        location: location,
        visual_profile: geminiData.visual_profile,
        haptic_profile: geminiData.haptic_profile,
        generation_status: "pending",
        media: null,
        created_at: firebase.firestore.FieldValue.serverTimestamp(),
        date_key: this._getTodayKey()
      };

      await this.db.collection("daily_vibes").add(doc);
      this.todayCount++;
      console.log(`[Storage] 碎片已入库 (${this.todayCount}/${this.MAX_DAILY_FRAGMENTS}): ${geminiData.state_code}`);
      return true;

    } catch (err) {
      console.error("[Storage] 写入 Firestore 失败:", err);
      return false;
    }
  }

  /**
   * 获取今日已入库的碎片数量
   */
  async _loadTodayCount() {
    if (!this.db) return;

    try {
      const todayKey = this._getTodayKey();
      const snapshot = await this.db.collection("daily_vibes")
        .where("date_key", "==", todayKey)
        .get();

      this.todayCount = snapshot.size;
      console.log(`[Storage] 今日已入库碎片: ${this.todayCount}/${this.MAX_DAILY_FRAGMENTS}`);
    } catch (err) {
      console.error("[Storage] 查询今日碎片数失败:", err);
      this.todayCount = 0;
    }
  }

  /**
   * 获取今日的所有碎片
   * @returns {Promise<Array>}
   */
  async getTodayFragments() {
    const serverFragments = await this.getFragmentsByDate(this._getTodayKey());
    if (serverFragments) return serverFragments;

    if (!this.isInitialized || !this.db) return [];

    try {
      const todayKey = this._getTodayKey();
      const snapshot = await this.db.collection("daily_vibes")
        .where("date_key", "==", todayKey)
        .orderBy("timestamp", "desc")
        .get();

      return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (err) {
      console.error("[Storage] 查询失败:", err);
      return [];
    }
  }

  /**
   * 内部：生成今日日期键 (YYYY-MM-DD)
   */
  _getTodayKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  async getFragmentsByDate(dateKey = this._getTodayKey()) {
    try {
      const response = await fetch(`/api/journal?date=${encodeURIComponent(dateKey)}`);
      if (!response.ok) throw new Error(`Journal API ${response.status}`);
      const payload = await response.json();
      this.todayCount = payload.summary?.count || 0;
      this.MAX_DAILY_FRAGMENTS = payload.max_daily_fragments || this.MAX_DAILY_FRAGMENTS;
      return payload.fragments || [];
    } catch (err) {
      console.warn("[Storage] 本地日记 API 查询失败，尝试 Firebase:", err.message);
      this.serverAvailable = false;
      return null;
    }
  }

  async getMonthSummary(monthKey) {
    try {
      const response = await fetch(`/api/journal/month?month=${encodeURIComponent(monthKey)}`);
      if (!response.ok) throw new Error(`Journal month API ${response.status}`);
      return await response.json();
    } catch (err) {
      console.warn("[Storage] 月视图查询失败:", err.message);
      return { month: monthKey, days: {} };
    }
  }

  async generateDailyMedia(dateKey = this._getTodayKey()) {
    const runtimeConfig = window.echoVibeRuntimeConfig || {};
    console.info("[EchoVibe Test][ImageModel][START] journal-generate", {
      trigger: "daily-journal",
      provider: runtimeConfig.image_provider || "server-selected",
      model: runtimeConfig.image_model || "server-selected",
      endpoint: "/api/journal/generate",
      dateKey
    });

    const response = await fetch("/api/journal/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date_key: dateKey })
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error?.message || `Generate API ${response.status}`);
    }

    const payload = await response.json();
    console.info("[EchoVibe Test][ImageModel][END] journal-generate", {
      engine: payload.media?.engine || "unknown",
      imageUrl: payload.media?.image_url || null,
      dateKey
    });
    return payload;
  }

  async _saveVibeFragmentToServer(geminiData, location) {
    if (!geminiData.journal_metadata?.should_record) return false;

    try {
      const response = await fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...geminiData,
          location,
          emotion_tag: this._deriveEmotionTag(geminiData)
        })
      });

      if (!response.ok) throw new Error(`Journal API ${response.status}`);
      const payload = await response.json();
      this.todayCount = payload.today_count ?? this.todayCount;
      this.MAX_DAILY_FRAGMENTS = payload.max_daily_fragments || this.MAX_DAILY_FRAGMENTS;
      if (!payload.saved) {
        console.log("[Storage] 本地日记未写入:", payload.reason);
        return false;
      }
      console.log(`[Storage] 本地日记已写入 (${this.todayCount}/${this.MAX_DAILY_FRAGMENTS})`);
      return true;
    } catch (err) {
      console.warn("[Storage] 本地日记 API 写入失败，尝试 Firebase:", err.message);
      this.serverAvailable = false;
      return null;
    }
  }

  _deriveEmotionTag(geminiData) {
    const state = geminiData.state_code;
    const prompt = String(geminiData.journal_metadata?.vibe_prompt || "").toLowerCase();
    if (state === "ALERT") return "urgent";
    if (prompt.includes("music") || prompt.includes("warm") || prompt.includes("amber")) return "warm";
    if (prompt.includes("rain") || prompt.includes("blue") || prompt.includes("river")) return "clear";
    if (prompt.includes("crowd") || prompt.includes("street") || prompt.includes("chatter")) return "lively";
    return state === "AMBIENT" ? "ambient" : "calm";
  }
}
