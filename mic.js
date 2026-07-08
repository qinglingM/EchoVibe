/* ==========================================================================
   EchoVibe — 麦克风拾音模块 (mic.js)
   3 秒滑窗录音 → Base64 编码 → 回调上层
   ========================================================================== */

class MicrophoneCapture {
  constructor() {
    this.stream = null;
    this.recorder = null;
    this.isListening = false;
    this.intervalId = null;
    this.cooldownTimeoutId = null;  // 新增：冷静期延时 ID
    this.onAudioReady = null;       // 回调: (base64String, mimeType, localMetrics) => void
    this.onError = null;            // 回调: (errorMessage) => void
    this.onStatusChange = null;     // 回调: (status) => void  "active" | "inactive" | "denied" | "cooldown"
    this.onVolumeChange = null;     // 回调: ({ level, rms, spectrum }) => void

    // 音频分析相关的属性（用于 API 超限时的本地 Gemma 驱动）
    this.audioContext = null;
    this.analyser = null;
    this.volumeIntervalId = null;
    this.volumeHistory = [];
  }

  /**
   * 请求麦克风权限并开始录音循环
   * 每 CHUNK_DURATION_MS 毫秒产出一段完整的音频 Base64
   */
  async startListening() {
    if (this.isListening) return;

    try {
      // 请求麦克风权限
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: ECHOV_CONFIG.MIC.SAMPLE_RATE,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true
        }
      });

      this._emitStatus("active");
      this.isListening = true;
      console.log("[Mic] 麦克风权限已获取，开始循环录音与本地特征分析");

      // 初始化 Web Audio API 用于本地特征提取
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioContext = new AudioCtx();
      const source = this.audioContext.createMediaStreamSource(this.stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.65;
      source.connect(this.analyser);

      if (this.audioContext.state === "suspended") {
        await this.audioContext.resume();
      }

      this.volumeHistory = [];
      const bufferLength = this.analyser.frequencyBinCount;
      const frequencyData = new Uint8Array(bufferLength);
      const timeDomainData = new Uint8Array(this.analyser.fftSize);

      // 每 100ms 采样一次音量
      this.volumeIntervalId = setInterval(() => {
        if (!this.isListening || !this.analyser) return;

        this.analyser.getByteFrequencyData(frequencyData);
        this.analyser.getByteTimeDomainData(timeDomainData);

        let rmsSum = 0;
        for (let i = 0; i < timeDomainData.length; i++) {
          const centered = (timeDomainData[i] - 128) / 128;
          rmsSum += centered * centered;
        }
        const rms = Math.sqrt(rmsSum / timeDomainData.length);
        const level = Math.min(100, rms * 180);
        const spectrum = this._buildSpectrumBands(frequencyData, 8);

        this.volumeHistory.push(level);

        if (this.onVolumeChange) {
          this.onVolumeChange({ level, rms, spectrum });
        }
      }, 100);

      // 开始第一轮录音
      this._startRecordingCycle();

    } catch (err) {
      console.error("[Mic] 麦克风权限被拒绝或不可用:", err);
      this._emitStatus("denied");
      if (this.onError) this.onError("麦克风权限被拒绝或设备不可用");
    }
  }

  /**
   * 停止拾音循环，释放麦克风资源
   */
  stopListening() {
    this.isListening = false;

    if (this.intervalId) {
      clearTimeout(this.intervalId);
      this.intervalId = null;
    }

    if (this.cooldownTimeoutId) {
      clearTimeout(this.cooldownTimeoutId);
      this.cooldownTimeoutId = null;
    }

    if (this.recorder && this.recorder.state !== "inactive") {
      this.recorder.stop();
    }

    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
      this.stream = null;
    }

    // 释放音频分析资源
    if (this.volumeIntervalId) {
      clearInterval(this.volumeIntervalId);
      this.volumeIntervalId = null;
    }
    if (this.audioContext) {
      if (this.audioContext.state !== "closed") {
        this.audioContext.close();
      }
      this.audioContext = null;
    }
    this.analyser = null;
    this.volumeHistory = [];

    this._emitStatus("inactive");
    console.log("[Mic] 拾音已停止");
  }

  /**
   * 内部：启动一轮 3 秒录音，结束后自动进入下一轮
   */
  _startRecordingCycle() {
    if (!this.isListening || !this.stream) return;

    const chunks = [];

    // 选择浏览器支持的最佳音频格式
    const mimeType = this._getSupportedMimeType();

    try {
      this.recorder = new MediaRecorder(this.stream, {
        mimeType: mimeType
      });
    } catch (e) {
      // 降级：不指定 mimeType，让浏览器自选
      this.recorder = new MediaRecorder(this.stream);
    }

    this.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    this.recorder.onstop = async () => {
      if (!this.isListening) return; // 如果已手动停止，不再处理

      if (chunks.length > 0) {
        const blob = new Blob(chunks, { type: this.recorder.mimeType });
        const actualMime = this.recorder.mimeType || "audio/webm";

        try {
          const base64 = await this._blobToBase64(blob);

          // 计算这段录音周期的平均和最大音量特征
          const avgVol = this.volumeHistory.length ? (this.volumeHistory.reduce((a, b) => a + b, 0) / this.volumeHistory.length) : 0;
          const maxVol = this.volumeHistory.length ? Math.max(...this.volumeHistory) : 0;

          console.log(`[Mic] 音频就绪: ${(blob.size / 1024).toFixed(1)}KB, ${actualMime} (AvgVol: ${avgVol.toFixed(1)}, MaxVol: ${maxVol.toFixed(1)})`);
          this.volumeHistory = []; // 清空以便下一轮重新累加

          if (this.onAudioReady) {
            this.onAudioReady(base64, actualMime, { avgVol, maxVol });
          }
        } catch (err) {
          console.error("[Mic] Base64 编码失败:", err);
        }
      }

      // 开启下一轮录音，加入冷静期以防超出 Gemini Quota (15 RPM)
      if (this.isListening) {
        this._emitStatus("cooldown");
        this.cooldownTimeoutId = setTimeout(() => {
          if (this.isListening) {
            this._emitStatus("active");
            this._startRecordingCycle();
          }
        }, ECHOV_CONFIG.MIC.COOLDOWN_MS);
      }
    };

    // 开始录制
    this.recorder.start();

    // 设定 3 秒后停止本轮录音（触发 onstop → 处理 → 自动重启）
    this.intervalId = setTimeout(() => {
      if (this.recorder && this.recorder.state === "recording") {
        this.recorder.stop();
      }
    }, ECHOV_CONFIG.MIC.CHUNK_DURATION_MS);
  }

  /**
   * 内部：Blob → Base64 纯数据字符串
   */
  _blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        // reader.result 格式: "data:audio/webm;base64,XXXXXX"
        // 我们只需要逗号后面的纯 Base64 部分
        const base64 = reader.result.split(",")[1];
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  /**
   * 内部：探测浏览器支持的最佳音频 MIME 类型
   * Gemini API 支持: audio/webm, audio/mp4, audio/wav, audio/ogg
   */
  _getSupportedMimeType() {
    const preferred = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/mp4"
    ];

    for (const mime of preferred) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }

    return ""; // 让浏览器自己选
  }

  /**
   * 内部：把频谱压缩成 UI 波形需要的固定数量柱状数据
   */
  _buildSpectrumBands(frequencyData, bandCount) {
    const bands = [];
    const usableLength = Math.max(1, frequencyData.length - 2);
    const bandSize = Math.max(1, Math.floor(usableLength / bandCount));

    for (let band = 0; band < bandCount; band++) {
      const start = band * bandSize + 2;
      const end = band === bandCount - 1 ? frequencyData.length : Math.min(frequencyData.length, start + bandSize);
      let sum = 0;
      let count = 0;

      for (let i = start; i < end; i++) {
        sum += frequencyData[i];
        count++;
      }

      bands.push(count ? Math.min(1, (sum / count) / 160) : 0);
    }

    return bands;
  }

  /**
   * 内部：触发状态变更通知
   */
  _emitStatus(status) {
    if (this.onStatusChange) {
      this.onStatusChange(status);
    }
  }
}
