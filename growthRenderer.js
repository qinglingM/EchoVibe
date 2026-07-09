/**
 * GrowthRenderer — Three.js 程序化植物生长动效引擎
 *
 * 将 AI 生成的图片以"从花心绽放"的方式揭示出来。
 * 动画分三阶段：抽茎 → 展叶 → 绽放(图片径向渐现)
 *
 * 依赖：Three.js r128+, GSAP 3.x (均通过 CDN 加载)
 */

/* global THREE, gsap */

class GrowthRenderer {
  /**
   * @param {HTMLElement} container — 将 canvas 渲染进的容器元素
   */
  constructor(container) {
    this.container = container;
    this.disposed = false;
    this.hasPlayed = false; // 是否已经播放过一次完整生长

    // Detect WebGL support
    try {
      const testCanvas = document.createElement("canvas");
      const gl = testCanvas.getContext("webgl") || testCanvas.getContext("experimental-webgl");
      if (!gl) throw new Error("no webgl");
      this.webglSupported = true;
    } catch {
      this.webglSupported = false;
    }

    if (!this.webglSupported || typeof THREE === "undefined") {
      console.warn("[GrowthRenderer] WebGL or Three.js not available, falling back to CSS animation.");
      return;
    }

    // Three.js scene setup
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this._resize();
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add("growth-canvas");

    // Animation params
    this.animParams = { growth: 0.0 };
    this.clock = new THREE.Clock();
    this.imageTexture = null;

    // Uniforms
    this.uniforms = {
      uTime:       { value: 0.0 },
      uGrowth:     { value: 0.0 },
      uResolution: { value: new THREE.Vector2(this.container.clientWidth, this.container.clientHeight) },
      uImage:      { value: null },
      uHasImage:   { value: 0.0 },
      // Plant color genes (defaults, will be overridden per fragment)
      uColorInner:  { value: new THREE.Color("#F6B8A8") },
      uColorOuter:  { value: new THREE.Color("#EC4899") },
      uColorCenter: { value: new THREE.Color("#FFE8D6") },
      uPetals:      { value: 5.0 },
      uStemBend:    { value: 1.2 },
    };

    // Shader material
    const geometry = new THREE.PlaneGeometry(2, 2);
    const material = new THREE.ShaderMaterial({
      vertexShader: GrowthRenderer.VERTEX_SHADER,
      fragmentShader: GrowthRenderer.FRAGMENT_SHADER,
      uniforms: this.uniforms,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.scene.add(this.mesh);

    // Render loop
    this._animFrameId = null;
    this._animate = this._animate.bind(this);
    this._onResize = this._onResize.bind(this);
    window.addEventListener("resize", this._onResize);
    this._animate();
  }

  // ── Public API ──────────────────────────────────────────────

  /**
   * Load an AI-generated image as a Three.js texture.
   * @param {string} url — image URL from Wanx API
   * @returns {Promise<void>}
   */
  loadImage(url) {
    if (!this.webglSupported) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin("anonymous");
      loader.load(
        url,
        (texture) => {
          texture.minFilter = THREE.LinearFilter;
          texture.magFilter = THREE.LinearFilter;
          this.imageTexture = texture;
          this.uniforms.uImage.value = texture;
          this.uniforms.uHasImage.value = 1.0;
          resolve();
        },
        undefined,
        (err) => {
          console.warn("[GrowthRenderer] Failed to load image texture:", err);
          // Continue without image — pure procedural plant will still render
          resolve();
        }
      );
    });
  }

  /**
   * Set plant color genes from a fragment's visual profile.
   * @param {Object} visualProfile — { primary_hex, secondary_hex, palette }
   */
  setColors(visualProfile) {
    if (!this.webglSupported || !visualProfile) return;
    const primary = visualProfile.primary_hex || "#EC4899";
    const secondary = visualProfile.secondary_hex || "#F97316";
    const palette = visualProfile.palette || [];
    this.uniforms.uColorOuter.value.set(primary);
    this.uniforms.uColorInner.value.set(secondary);
    this.uniforms.uColorCenter.value.set(palette[2] || "#FFE8D6");
  }

  /**
   * Start the growth animation from seed to full bloom.
   * @param {number} durationMs — animation duration in ms (default 4000)
   * @returns {Promise<void>} — resolves when animation completes
   */
  startGrowth(durationMs = 4000) {
    if (!this.webglSupported) {
      return this._cssFallbackGrowth(durationMs);
    }
    this.animParams.growth = 0.0;
    this.uniforms.uGrowth.value = 0.0;

    return new Promise((resolve) => {
      gsap.to(this.animParams, {
        growth: 1.0,
        duration: durationMs / 1000,
        ease: "power2.out",
        onUpdate: () => {
          this.uniforms.uGrowth.value = this.animParams.growth;
        },
        onComplete: () => {
          this.hasPlayed = true;
          resolve();
        }
      });
    });
  }

  /**
   * Jump directly to full bloom state (for re-opening modal after first play).
   */
  showFullBloom() {
    if (!this.webglSupported) return;
    this.animParams.growth = 1.0;
    this.uniforms.uGrowth.value = 1.0;
    this.hasPlayed = true;
  }

  /**
   * Wither animation: bloom → seed (for transitioning between states).
   * @param {number} durationMs
   * @returns {Promise<void>}
   */
  wither(durationMs = 1500) {
    if (!this.webglSupported) return Promise.resolve();
    return new Promise((resolve) => {
      gsap.to(this.animParams, {
        growth: 0.0,
        duration: durationMs / 1000,
        ease: "power2.in",
        onUpdate: () => {
          this.uniforms.uGrowth.value = this.animParams.growth;
        },
        onComplete: resolve
      });
    });
  }

  /**
   * Reset to seed state.
   */
  reset() {
    this.animParams.growth = 0.0;
    if (this.webglSupported) {
      this.uniforms.uGrowth.value = 0.0;
    }
    this.hasPlayed = false;
  }

  /**
   * Dispose all WebGL resources.
   */
  dispose() {
    this.disposed = true;
    if (this._animFrameId) cancelAnimationFrame(this._animFrameId);
    window.removeEventListener("resize", this._onResize);

    if (this.webglSupported) {
      if (this.imageTexture) this.imageTexture.dispose();
      if (this.mesh) {
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
      }
      if (this.renderer) {
        this.renderer.dispose();
        if (this.renderer.domElement && this.renderer.domElement.parentNode) {
          this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
        }
      }
    }
    this.scene = null;
    this.camera = null;
    this.renderer = null;
  }

  // ── Private ─────────────────────────────────────────────────

  _animate() {
    if (this.disposed) return;
    this._animFrameId = requestAnimationFrame(this._animate);
    this.uniforms.uTime.value = this.clock.getElapsedTime();
    this.renderer.render(this.scene, this.camera);
  }

  _resize() {
    const w = this.container.clientWidth || 400;
    const h = this.container.clientHeight || 460;
    this.renderer.setSize(w, h);
    this.uniforms.uResolution.value.set(w, h);
  }

  _onResize() {
    if (this.disposed || !this.webglSupported) return;
    this._resize();
  }

  /** CSS fallback for devices without WebGL */
  _cssFallbackGrowth(durationMs) {
    // Find the img inside the container
    const img = this.container.querySelector("img");
    if (img) {
      img.style.transition = `transform ${durationMs}ms cubic-bezier(0.16, 1, 0.3, 1), opacity ${durationMs * 0.6}ms ease-out`;
      img.style.transform = "scale(0.1)";
      img.style.opacity = "0";
      // Force reflow
      void img.offsetWidth;
      img.style.transform = "scale(1)";
      img.style.opacity = "1";
    }
    return new Promise(resolve => setTimeout(resolve, durationMs));
  }
}

// ── GLSL Shaders ──────────────────────────────────────────────

GrowthRenderer.VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 1.0);
  }
`;

GrowthRenderer.FRAGMENT_SHADER = `
  precision mediump float;

  uniform float uTime;
  uniform float uGrowth;
  uniform vec2 uResolution;
  uniform sampler2D uImage;
  uniform float uHasImage;

  uniform vec3 uColorInner;
  uniform vec3 uColorOuter;
  uniform vec3 uColorCenter;
  uniform float uPetals;
  uniform float uStemBend;

  varying vec2 vUv;

  mat2 rotate2d(float angle) {
    return mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
  }

  float getStemX(float y, float bend, float time) {
    float yFactor = y + 0.45;
    float sway = sin(yFactor * 3.0 - time * 0.8) * 0.04 * bend;
    float curve = sin(yFactor * 2.0) * 0.08 * bend;
    return sway + curve;
  }

  void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution.xy) / uResolution.y;

    float yBase = -0.45;
    float yTip = yBase + clamp(uGrowth / 0.8, 0.0, 1.0) * 0.65;

    vec3 finalCol = vec3(0.0);
    float finalAlpha = 0.0;

    // ──── 1. 茎干 (Stem) ────
    float stemMask = 0.0;
    if (uv.y >= yBase && uv.y <= yTip) {
      float stemX = getStemX(uv.y, uStemBend, uTime);
      float distToStem = abs(uv.x - stemX);
      float thickness = 0.012 * (1.0 - (uv.y - yBase) * 0.4);
      stemMask = smoothstep(thickness, thickness - 0.003, distToStem);
    }

    // ──── 2. 叶片 (Leaves) ────
    float leaf1Mask = 0.0;
    float leaf2Mask = 0.0;

    float yLeaf1 = yBase + 0.22;
    if (yTip >= yLeaf1) {
      float stemX1 = getStemX(yLeaf1, uStemBend, uTime);
      vec2 leafUv1 = uv - vec2(stemX1, yLeaf1);
      vec2 rotUv1 = rotate2d(-0.4) * leafUv1;
      float leafGrowth1 = clamp((uGrowth - 0.3) * 3.0, 0.0, 1.0);
      float leafLen = 0.16 * leafGrowth1;
      float leafWid = 0.038 * leafGrowth1;
      if (rotUv1.x <= 0.0 && rotUv1.x >= -leafLen) {
        float distToLeaf = length(vec2((rotUv1.x + leafLen * 0.5) / (leafLen * 0.5), rotUv1.y / leafWid));
        leaf1Mask = smoothstep(1.0, 0.8, distToLeaf);
        float veinPattern = sin((rotUv1.x - rotUv1.y) * 90.0) * 0.18 + sin(rotUv1.y * 120.0) * 0.15;
        leaf1Mask *= (0.85 + veinPattern * leaf1Mask);
      }
    }

    float yLeaf2 = yBase + 0.42;
    if (yTip >= yLeaf2) {
      float stemX2 = getStemX(yLeaf2, uStemBend, uTime);
      vec2 leafUv2 = uv - vec2(stemX2, yLeaf2);
      vec2 rotUv2 = rotate2d(0.4) * leafUv2;
      float leafGrowth2 = clamp((uGrowth - 0.5) * 3.0, 0.0, 1.0);
      float leafLen = 0.14 * leafGrowth2;
      float leafWid = 0.034 * leafGrowth2;
      if (rotUv2.x >= 0.0 && rotUv2.x <= leafLen) {
        float distToLeaf = length(vec2((rotUv2.x - leafLen * 0.5) / (leafLen * 0.5), rotUv2.y / leafWid));
        leaf2Mask = smoothstep(1.0, 0.8, distToLeaf);
        float veinPattern = sin((rotUv2.x + rotUv2.y) * 90.0) * 0.18 + sin(rotUv2.y * 120.0) * 0.15;
        leaf2Mask *= (0.85 + veinPattern * leaf2Mask);
      }
    }

    // ──── 3. 花朵 + 图片揭示 (Flower & Image Reveal) ────
    float flowerMask = 0.0;
    float coreMask = 0.0;
    float flowerGrowth = clamp((uGrowth - 0.78) * 5.0, 0.0, 1.0);

    float tipX = getStemX(yTip, uStemBend, uTime);
    vec2 flowerUv = uv - vec2(tipX, yTip);

    if (flowerGrowth > 0.01) {
      float r = length(flowerUv);
      float theta = atan(flowerUv.y, flowerUv.x);
      float petalMod = sin(theta * uPetals - uTime * 0.3) * 0.04 * flowerGrowth;
      float flowerRadius = 0.11 * flowerGrowth + petalMod;
      flowerMask = smoothstep(flowerRadius + 0.02, flowerRadius - 0.02, r);
      coreMask = smoothstep(0.04 * flowerGrowth, 0.0, r) * 0.95;
    }

    // ──── 4. 颜色合成 ────
    vec3 greenStem = vec3(0.08, 0.42, 0.28);
    vec3 greenLeaf = vec3(0.12, 0.55, 0.34);

    vec3 plantCol = mix(vec3(0.0), greenStem, stemMask);
    plantCol = mix(plantCol, greenLeaf, leaf1Mask);
    plantCol = mix(plantCol, greenLeaf, leaf2Mask);
    float plantAlpha = max(stemMask, max(leaf1Mask, leaf2Mask));

    vec3 flowerCol = mix(uColorOuter, uColorInner, smoothstep(0.12, 0.0, length(flowerUv)));
    flowerCol = mix(flowerCol, uColorCenter, coreMask);
    float flowerAlpha = max(flowerMask, coreMask);

    // ──── 5. 图片从花心径向绽放 (Image radial reveal) ────
    vec3 imageCol = vec3(0.0);
    float imageReveal = 0.0;
    if (uHasImage > 0.5 && flowerGrowth > 0.1) {
      // 将整个屏幕的 UV 映射到纹理坐标
      vec2 imgUv = gl_FragCoord.xy / uResolution.xy;
      imgUv.y = 1.0 - imgUv.y; // flip Y
      imageCol = texture2D(uImage, imgUv).rgb;

      // 以花心为中心的径向揭示遮罩
      float revealRadius = flowerGrowth * 0.85; // 最终揭示至 85% 屏高
      float dist = length(uv - vec2(tipX, yTip));
      imageReveal = smoothstep(revealRadius, revealRadius - 0.08, dist);

      // 在绽放后期，图片逐渐扩展到全屏
      float fullScreenPhase = clamp((flowerGrowth - 0.6) * 2.5, 0.0, 1.0);
      float fullScreenDist = length(uv);
      float fullScreenMask = smoothstep(fullScreenPhase * 1.2, fullScreenPhase * 1.2 - 0.15, fullScreenDist);
      imageReveal = max(imageReveal, fullScreenMask);
    }

    // ──── 6. 最终混合 ────
    // 纯黑透明背景
    vec3 col = vec3(0.0);
    float alpha = 0.0;

    // 先画植物
    if (plantAlpha > 0.01) {
      col = plantCol;
      alpha = plantAlpha * 0.85;
    }

    // 花朵叠加
    if (flowerAlpha > 0.01) {
      col = mix(col, flowerCol, flowerAlpha);
      alpha = max(alpha, flowerAlpha * 0.9);
    }

    // 图片叠加：图片优先级最高，逐渐覆盖植物和花朵
    if (imageReveal > 0.01) {
      col = mix(col, imageCol, imageReveal * 0.92);
      alpha = max(alpha, imageReveal * 0.95);
    }

    // 粒子散落光点
    float particleStrength = 0.0;
    if (flowerGrowth > 0.4) {
      for (int i = 0; i < 5; i++) {
        vec2 pPos = vec2(
          tipX + sin(float(i) * 1.8 + uTime * 0.4) * 0.1,
          yTip + cos(float(i) * 2.5 + uTime * 0.5) * 0.1
        );
        float dist = length(uv - pPos);
        particleStrength += smoothstep(0.007, 0.0, dist) * 0.5 * flowerGrowth;
      }
    }
    col += vec3(1.0, 0.9, 0.7) * particleStrength;
    alpha = max(alpha, particleStrength);

    gl_FragColor = vec4(col, alpha);
  }
`;
