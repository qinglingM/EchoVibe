/**
 * GrowthRenderer — WebGL image growth reveal engine
 *
 * The image generation API still provides the final picture. This renderer
 * uses that picture as a texture and reveals it with a bottom-up organic mask,
 * so the whole image appears to grow into existence instead of fading in.
 */

/* global THREE */

class GrowthRenderer {
  /**
   * @param {HTMLElement} container — element that receives the WebGL canvas
   */
  constructor(container) {
    this.container = container;
    this.disposed = false;
    this.hasPlayed = false;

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

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);

    this.uniforms = {
      uTime: { value: 0.0 },
      uGrowth: { value: 0.0 },
      uResolution: { value: new THREE.Vector2(this.container.clientWidth, this.container.clientHeight) },
      uImageResolution: { value: new THREE.Vector2(1, 1) },
      uImage: { value: null },
      uHasImage: { value: 0.0 },
      uColorInner: { value: new THREE.Color("#8EF6FF") },
      uColorOuter: { value: new THREE.Color("#06B6D4") },
      uColorCenter: { value: new THREE.Color("#F6FEFF") },
      uSeedX: { value: 0.5 },
      uEnergy: { value: 0.2 },
      uRhythm: { value: 0.2 },
      uTreble: { value: 0.2 },
      uBass: { value: 0.2 },
      uSoftness: { value: 0.75 },
      uBrightness: { value: 0.45 },
      uDensity: { value: 0.25 },
      uWarmth: { value: 0.5 },
    };

    this.animParams = { growth: 0.0 };
    this.audioTarget = {
      energy: 0.2,
      rhythm: 0.2,
      treble: 0.2,
      bass: 0.2,
      softness: 0.75,
      brightness: 0.45,
      density: 0.25,
      warmth: 0.5,
    };
    this.clock = new THREE.Clock();
    this.imageTexture = null;
    this._growthTweenFrame = null;

    this._resize();
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add("growth-canvas");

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

    this._animFrameId = null;
    this._animate = this._animate.bind(this);
    this._onResize = this._onResize.bind(this);
    window.addEventListener("resize", this._onResize);
    this._animate();
  }

  loadImage(url) {
    if (!this.webglSupported) return Promise.resolve();

    return new Promise((resolve, reject) => {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin("anonymous");
      loader.load(
        url,
        (texture) => {
          if (this.disposed) {
            texture.dispose();
            resolve();
            return;
          }

          if (this.imageTexture) this.imageTexture.dispose();
          texture.minFilter = THREE.LinearFilter;
          texture.magFilter = THREE.LinearFilter;
          texture.wrapS = THREE.ClampToEdgeWrapping;
          texture.wrapT = THREE.ClampToEdgeWrapping;

          this.imageTexture = texture;
          this.uniforms.uImage.value = texture;
          this.uniforms.uHasImage.value = 1.0;
          this.uniforms.uImageResolution.value.set(
            texture.image?.naturalWidth || texture.image?.width || 1,
            texture.image?.naturalHeight || texture.image?.height || 1
          );
          resolve();
        },
        undefined,
        (err) => {
          console.warn("[GrowthRenderer] Texture load failed, using CSS fallback.", err);
          reject(err);
        }
      );
    });
  }

  setColors(visualProfile) {
    if (!this.webglSupported || !visualProfile) return;
    const primary = visualProfile.color?.primary_hex || visualProfile.primary_hex || "#06B6D4";
    const secondary = visualProfile.color?.secondary_hex || visualProfile.secondary_hex || "#8EF6FF";
    const palette = visualProfile.color?.palette || visualProfile.palette || [];
    this.uniforms.uColorOuter.value.set(primary);
    this.uniforms.uColorInner.value.set(secondary);
    this.uniforms.uColorCenter.value.set(palette[2] || "#F6FEFF");
  }

  setAudioState(data = {}) {
    if (!this.webglSupported || !data) return;
    const sound = data.sound_profile || data.soundProfile || data;
    const emotional = data.emotional_profile || data.emotionalProfile || data;
    const pick = (...values) => {
      for (const value of values) {
        const num = Number(value);
        if (Number.isFinite(num)) return Math.max(0, Math.min(1, num));
      }
      return null;
    };

    this.audioTarget.energy = pick(sound.visual_energy, sound.visualEnergy, sound.energy, emotional.energy) ?? this.audioTarget.energy;
    this.audioTarget.rhythm = pick(sound.rhythm_density, sound.rhythmDensity, sound.rhythm_density_norm, sound.rhythmDensityNorm) ?? this.audioTarget.rhythm;
    this.audioTarget.treble = pick(sound.treble_intensity, sound.trebleIntensity) ?? this.audioTarget.treble;
    this.audioTarget.bass = pick(sound.bass_intensity, sound.bassIntensity) ?? this.audioTarget.bass;
    this.audioTarget.softness = pick(emotional.softness) ?? this.audioTarget.softness;
    this.audioTarget.brightness = pick(sound.brightness) ?? this.audioTarget.brightness;
    this.audioTarget.density = pick(emotional.density, sound.band_richness, sound.bandRichness) ?? this.audioTarget.density;
    this.audioTarget.warmth = pick(emotional.warmth) ?? this.audioTarget.warmth;
  }

  startGrowth(durationMs = 3600) {
    if (!this.webglSupported || !this.uniforms.uImage.value) {
      return this._cssFallbackGrowth(durationMs);
    }

    this.animParams.growth = 0.0;
    this.uniforms.uGrowth.value = 0.0;
    return this._animateGrowthTo(1.0, durationMs, GrowthRenderer.easeInOutSine).then(() => {
      this.hasPlayed = true;
    });
  }

  showFullBloom() {
    if (!this.webglSupported) return;
    this.animParams.growth = 1.0;
    this.uniforms.uGrowth.value = 1.0;
    this.hasPlayed = true;
  }

  wither(durationMs = 1500) {
    if (!this.webglSupported) return Promise.resolve();
    return this._animateGrowthTo(0.0, durationMs, GrowthRenderer.easeInQuad);
  }

  reset() {
    this.animParams.growth = 0.0;
    if (this.webglSupported) this.uniforms.uGrowth.value = 0.0;
    this.hasPlayed = false;
  }

  dispose() {
    this.disposed = true;
    if (this._animFrameId) cancelAnimationFrame(this._animFrameId);
    if (this._growthTweenFrame) cancelAnimationFrame(this._growthTweenFrame);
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

  _animate() {
    if (this.disposed || !this.webglSupported) return;
    this._animFrameId = requestAnimationFrame(this._animate);
    this.uniforms.uTime.value = this.clock.getElapsedTime();
    this._smoothAudioUniform("uEnergy", this.audioTarget.energy);
    this._smoothAudioUniform("uRhythm", this.audioTarget.rhythm);
    this._smoothAudioUniform("uTreble", this.audioTarget.treble);
    this._smoothAudioUniform("uBass", this.audioTarget.bass);
    this._smoothAudioUniform("uSoftness", this.audioTarget.softness);
    this._smoothAudioUniform("uBrightness", this.audioTarget.brightness);
    this._smoothAudioUniform("uDensity", this.audioTarget.density);
    this._smoothAudioUniform("uWarmth", this.audioTarget.warmth);
    this.renderer.render(this.scene, this.camera);
  }

  _smoothAudioUniform(name, target) {
    const uniform = this.uniforms[name];
    if (!uniform) return;
    uniform.value += (target - uniform.value) * 0.055;
  }

  _resize() {
    if (!this.webglSupported) return;
    const w = this.container.clientWidth || window.innerWidth || 400;
    const h = this.container.clientHeight || window.innerHeight || 700;
    this.renderer.setSize(w, h);
    this.uniforms.uResolution.value.set(w, h);
  }

  _onResize() {
    if (this.disposed || !this.webglSupported) return;
    this._resize();
  }

  _animateGrowthTo(target, durationMs, easing) {
    if (this._growthTweenFrame) cancelAnimationFrame(this._growthTweenFrame);
    const start = this.uniforms.uGrowth.value;
    const delta = target - start;
    const startedAt = performance.now();

    return new Promise((resolve) => {
      const step = (now) => {
        if (this.disposed) {
          resolve();
          return;
        }
        const elapsed = now - startedAt;
        const t = Math.min(1, elapsed / Math.max(1, durationMs));
        const eased = easing(t);
        const value = start + delta * eased;
        this.animParams.growth = value;
        this.uniforms.uGrowth.value = value;

        if (t < 1) {
          this._growthTweenFrame = requestAnimationFrame(step);
        } else {
          this._growthTweenFrame = null;
          this.animParams.growth = target;
          this.uniforms.uGrowth.value = target;
          resolve();
        }
      };

      this._growthTweenFrame = requestAnimationFrame(step);
    });
  }

  _cssFallbackGrowth(durationMs) {
    const img = this.container.querySelector("img");
    if (img) {
      img.classList.remove("is-visible");
      img.style.clipPath = "inset(100% 0 0 0)";
      img.style.transition = `clip-path ${durationMs}ms cubic-bezier(0.16, 1, 0.3, 1), opacity 900ms ease`;
      void img.offsetWidth;
      img.classList.add("is-visible");
      img.style.clipPath = "inset(0 0 0 0)";
      setTimeout(() => {
        img.style.clipPath = "";
        img.style.transition = "";
      }, durationMs + 80);
    }
    return new Promise((resolve) => setTimeout(resolve, durationMs));
  }
}

GrowthRenderer.easeInOutSine = function easeInOutSine(t) {
  return -(Math.cos(Math.PI * t) - 1) / 2;
};

GrowthRenderer.easeInQuad = function easeInQuad(t) {
  return t * t;
};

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
  uniform vec2 uImageResolution;
  uniform sampler2D uImage;
  uniform float uHasImage;
  uniform vec3 uColorInner;
  uniform vec3 uColorOuter;
  uniform vec3 uColorCenter;
  uniform float uSeedX;
  uniform float uEnergy;
  uniform float uRhythm;
  uniform float uTreble;
  uniform float uBass;
  uniform float uSoftness;
  uniform float uBrightness;
  uniform float uDensity;
  uniform float uWarmth;

  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float value = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 5; i++) {
      value += amp * noise(p);
      p *= 2.05;
      amp *= 0.5;
    }
    return value;
  }

  vec2 coverUv(vec2 uv) {
    float screenAspect = uResolution.x / max(uResolution.y, 1.0);
    float imageAspect = uImageResolution.x / max(uImageResolution.y, 1.0);
    vec2 result = uv;
    if (screenAspect > imageAspect) {
      float scale = imageAspect / screenAspect;
      result.y = (uv.y - 0.5) * scale + 0.5;
    } else {
      float scale = screenAspect / imageAspect;
      result.x = (uv.x - 0.5) * scale + 0.5;
    }
    return result;
  }

  float particleLayer(vec2 uv, float scale, float speed) {
    vec2 grid = uv * scale;
    vec2 cell = floor(grid);
    vec2 local = fract(grid);
    float rnd = hash(cell);
    vec2 point = vec2(hash(cell + 13.7), hash(cell + 41.3));
    point.y = fract(point.y + uTime * speed * (0.08 + uRhythm * 0.18));
    float d = length(local - point);
    float sparkle = smoothstep(0.055, 0.0, d);
    float twinkle = 0.45 + 0.55 * sin(uTime * (1.4 + uRhythm * 5.0) + rnd * 6.2831);
    return sparkle * twinkle * step(0.72 - uDensity * 0.32 - uEnergy * 0.18, rnd);
  }

  void main() {
    if (uHasImage < 0.5) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec2 uv = vUv;
    vec2 centered = uv - vec2(uSeedX, 0.10);
    float breath = 1.0 + sin(uTime * (0.65 + uRhythm * 2.2)) * 0.012 * (0.45 + uEnergy);
    vec2 breathUv = (uv - 0.5) / breath + 0.5;

    float growth = smoothstep(0.0, 1.0, uGrowth);
    float n1 = fbm(vec2(breathUv.x * 3.4, breathUv.y * 2.6 - uTime * (0.055 + uRhythm * 0.05)));
    float n2 = fbm(vec2(breathUv.x * 9.0 + 4.0, breathUv.y * 7.0 + uTime * (0.08 + uTreble * 0.09)));

    vec2 flow = vec2(
      sin(breathUv.y * 16.0 + uTime * (0.22 + uRhythm * 1.8)) * (0.002 + uEnergy * 0.010),
      cos(breathUv.x * 12.0 + uTime * (0.18 + uBass * 1.1)) * (0.0015 + uBass * 0.008)
    );
    flow += (vec2(n1, n2) - 0.5) * (0.004 + uEnergy * 0.016 + (1.0 - uSoftness) * 0.012);
    vec2 imgUv = coverUv(breathUv + flow * growth);
    vec4 tex = texture2D(uImage, imgUv);

    // Main living front: bottom-to-top, but curved and uneven like a form growing.
    float verticalFront = breathUv.y - (growth * 1.26 - 0.10);
    verticalFront += (n1 - 0.5) * 0.22 + (n2 - 0.5) * 0.07;

    // A central root path makes the image begin as a seed instead of a flat wipe.
    float rootCurve = 0.5 + sin(breathUv.y * 5.6 + n1 * 2.2) * (0.035 + growth * 0.06);
    float rootDistance = abs(breathUv.x - rootCurve);
    float rootWidth = mix(0.025, 0.42, growth) * smoothstep(0.0, 0.74, growth);
    float rootReach = smoothstep(growth + 0.16, growth - 0.10, breathUv.y);
    float rootMask = smoothstep(rootWidth, rootWidth * 0.42, rootDistance) * rootReach;

    float organicMask = rootMask;
    float frontMask = smoothstep(0.04, -0.03, verticalFront);
    float reveal = clamp(max(frontMask, organicMask), 0.0, 1.0);

    // Late-stage detail fill ensures the whole API image resolves cleanly.
    float detailFill = smoothstep(0.70, 0.98, growth);
    reveal = max(reveal, detailFill);

    float edge = smoothstep(0.01, 0.0, abs(verticalFront)) * (1.0 - detailFill);
    edge += (1.0 - smoothstep(0.0, 0.08, abs(rootDistance - rootWidth))) * rootReach * (1.0 - detailFill) * 0.22;

    vec3 color = tex.rgb;
    float pulse = 0.82 + 0.18 * sin(uTime * (1.0 + uRhythm * 4.5));
    float membrane = smoothstep(0.18, 0.78, fbm(breathUv * vec2(5.0, 7.5) + uTime * 0.035));
    vec3 warmGlow = mix(vec3(0.45, 0.78, 1.0), vec3(1.0, 0.58, 0.24), uWarmth);
    color = mix(color, color * (1.08 + uBrightness * 0.2) + uColorInner * 0.10, smoothstep(0.02, 0.88, reveal));
    color += (uColorCenter * 1.2 + uColorOuter * 0.45) * edge * (0.45 + 0.35 * pulse);
    color += warmGlow * membrane * (0.025 + uEnergy * 0.10 + uBrightness * 0.08) * growth;
    color += vec3(0.55, 0.85, 1.0) * uTreble * (0.04 + 0.16 * membrane) * growth;

    // Seed glow before the image becomes readable.
    float seed = smoothstep(0.12, 0.0, length(centered * vec2(1.2, 2.2))) * (1.0 - smoothstep(0.08, 0.34, growth));
    color += (uColorInner * 0.9 + uColorCenter * 0.55) * seed;

    float particles = particleLayer(uv, 34.0 + uDensity * 34.0, 1.0) + particleLayer(uv + 17.3, 18.0, 0.55) * 0.55;
    color += (uColorCenter * 0.7 + warmGlow * 0.55) * particles * (0.18 + uEnergy * 0.65 + uTreble * 0.35) * growth;

    float alpha = clamp(reveal * tex.a + seed * 0.75 + edge * 0.55, 0.0, 1.0);
    alpha = clamp(alpha + particles * (0.08 + uDensity * 0.12) * growth, 0.0, 1.0);
    gl_FragColor = vec4(color, alpha);
  }
`;
