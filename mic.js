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
    this.featureHistory = [];
    this.previousLevel = 0;
    this.previousSpectrum = null;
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
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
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
      this.analyser.fftSize = ECHOV_CONFIG.MIC.FFT_SIZE || 2048;
      this.analyser.smoothingTimeConstant = ECHOV_CONFIG.MIC.SMOOTHING ?? 0.22;
      this.analyser.minDecibels = -90;
      this.analyser.maxDecibels = -10;
      source.connect(this.analyser);

      if (this.audioContext.state === "suspended") {
        await this.audioContext.resume();
      }

      this.volumeHistory = [];
      this.featureHistory = [];
      this.previousLevel = 0;
      this.previousSpectrum = null;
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
        const level = Math.min(100, rms * 280);
        const spectrum = this._buildSpectrumBands(frequencyData, 8);
        const spectral = this._extractSpectralFeatures(frequencyData, level);

        this.volumeHistory.push(level);
        this.featureHistory.push(spectral);
        this.previousLevel = level;

        if (this.onVolumeChange) {
          this.onVolumeChange({ level, rms, spectrum, ...spectral });
        }
      }, 80);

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
    this.featureHistory = [];
    this.previousLevel = 0;
    this.previousSpectrum = null;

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
          const localFeatures = this._summarizeFeatureHistory(avgVol, maxVol);

          console.log(`[Mic] 音频就绪: ${(blob.size / 1024).toFixed(1)}KB, ${actualMime} (AvgVol: ${avgVol.toFixed(1)}, MaxVol: ${maxVol.toFixed(1)}, Energy: ${localFeatures.energy.toFixed(2)}, Brightness: ${localFeatures.brightness.toFixed(2)})`);
          this.volumeHistory = []; // 清空以便下一轮重新累加
          this.featureHistory = [];

          if (this.onAudioReady) {
            this.onAudioReady(base64, actualMime, { avgVol, maxVol, ...localFeatures });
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

  _extractSpectralFeatures(frequencyData, level) {
    const nyquist = (this.audioContext?.sampleRate || ECHOV_CONFIG.MIC.SAMPLE_RATE || 44100) / 2;
    const bucketCount = frequencyData.length;
    const bandEnergy = (fromHz, toHz) => {
      const start = Math.max(0, Math.floor((fromHz / nyquist) * bucketCount));
      const end = Math.min(bucketCount, Math.ceil((toHz / nyquist) * bucketCount));
      let sum = 0;
      let count = 0;
      for (let i = start; i < end; i++) {
        sum += frequencyData[i] / 255;
        count++;
      }
      return count ? sum / count : 0;
    };

    const bass = bandEnergy(20, 250);
    const lowMid = bandEnergy(250, 900);
    const mid = bandEnergy(900, 2400);
    const treble = bandEnergy(2400, 9000);
    const currentSpectrum = Array.from(frequencyData, value => value / 255);
    let spectralFluxSum = 0;
    if (this.previousSpectrum && this.previousSpectrum.length === currentSpectrum.length) {
      for (let i = 0; i < currentSpectrum.length; i++) {
        spectralFluxSum += Math.max(0, currentSpectrum[i] - this.previousSpectrum[i]);
      }
    }
    this.previousSpectrum = currentSpectrum;
    const spectralFlux = Math.min(1, spectralFluxSum / Math.max(1, bucketCount));

    let weighted = 0;
    let total = 0;
    for (let i = 1; i < bucketCount; i++) {
      const value = frequencyData[i] / 255;
      weighted += value * (i / bucketCount);
      total += value;
    }

    const centroid = total ? weighted / total : 0;
    const brightness = Math.min(1, (treble * 0.65 + centroid * 0.7));
    const bassIntensity = Math.min(1, bass * 1.4);
    const midPresence = Math.min(1, (lowMid + mid) * 0.8);
    const rhythm = Math.min(1, Math.abs(level - this.previousLevel) / 14);
    const contrast = Math.min(1, Math.max(0, level - this.previousLevel) / 20);
    const loudness = Math.min(1, level / 34);
    const activity = Math.min(1, rhythm * 0.45 + spectralFlux * 0.35 + contrast * 0.2);
    const clarity = Math.min(1, midPresence * 0.5 + centroid * 0.3 + loudness * 0.2);
    const bandRichness = [bass, lowMid, mid, treble].filter(value => value > 0.08).length / 4;
    const energy = Math.min(1, rhythm * 0.45 + spectralFlux * 0.25 + contrast * 0.15 + loudness * 0.15);

    return {
      energy,
      loudness,
      activity,
      brightness,
      lowMid,
      mid,
      bassIntensity,
      midPresence,
      trebleIntensity: Math.min(1, treble * 1.45),
      rhythmDensity: rhythm,
      dynamicContrast: contrast,
      spectralFlux,
      onsetCandidate: spectralFlux > 0.018 || contrast > 0.12 ? 1 : 0,
      onsetRate: 0,
      clarity,
      bandRichness,
      spectralCentroid: centroid
    };
  }

  _summarizeFeatureHistory(avgVol, maxVol) {
    const features = this.featureHistory;
    const avg = (key) => features.length
      ? features.reduce((sum, item) => sum + (item[key] || 0), 0) / features.length
      : 0;
    const max = (key) => features.length
      ? Math.max(...features.map(item => item[key] || 0))
      : 0;
    const min = (key) => features.length
      ? Math.min(...features.map(item => item[key] || 0))
      : 0;
    const normalizeRecent = (key, value) => {
      const recentMin = min(key);
      const recentMax = max(key);
      const denom = recentMax - recentMin;
      if (denom <= 0.0001) return 0;
      return Math.max(0, Math.min(1, ((Number(value) || 0) - recentMin) / denom));
    };

    const loudness = Math.min(1, maxVol / 34);
    const rhythmDensity = Math.max(avg("rhythmDensity"), max("rhythmDensity") * 0.75);
    const spectralFlux = Math.max(avg("spectralFlux"), max("spectralFlux") * 0.75);
    const dynamicContrast = Math.max(avg("dynamicContrast"), (maxVol - avgVol) / 34);
    const onsetRate = features.length
      ? features.reduce((sum, item) => sum + (item.onsetCandidate || 0), 0) / features.length
      : 0;
    const rhythmDensityNorm = normalizeRecent("rhythmDensity", rhythmDensity);
    const spectralFluxNorm = normalizeRecent("spectralFlux", spectralFlux);
    const dynamicContrastNorm = normalizeRecent("dynamicContrast", dynamicContrast);
    const loudnessNorm = normalizeRecent("loudness", loudness);
    const onsetRateNorm = Math.max(normalizeRecent("onsetCandidate", onsetRate), onsetRate);
    const visualActivity = Math.min(1,
      rhythmDensityNorm * 0.45 +
      spectralFluxNorm * 0.25 +
      dynamicContrastNorm * 0.15 +
      loudnessNorm * 0.15
    );

    return {
      energy: visualActivity,
      visualEnergy: visualActivity,
      loudness,
      loudnessNorm,
      activity: Math.min(1, avg("activity") * 0.5 + visualActivity * 0.5),
      brightness: avg("brightness"),
      lowMid: avg("lowMid"),
      mid: avg("mid"),
      bassIntensity: avg("bassIntensity"),
      midPresence: avg("midPresence"),
      trebleIntensity: avg("trebleIntensity"),
      rhythmDensity,
      rhythmDensityNorm,
      dynamicContrast,
      dynamicContrastNorm,
      spectralFlux,
      spectralFluxNorm,
      onsetRate,
      onsetRateNorm,
      clarity: avg("clarity"),
      bandRichness: avg("bandRichness"),
      spectralCentroid: avg("spectralCentroid")
    };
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
