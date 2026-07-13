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
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 10);
    this.camera.position.set(0, 0, 3);
    this.cameraTarget = new THREE.Vector3(0, 0, 0);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);

    this.layerUniforms = {
      outer: this._createLayerUniforms(GrowthRenderer.LAYER_CONFIG.outer),
      inner: this._createLayerUniforms(GrowthRenderer.LAYER_CONFIG.inner),
    };
    // Keep the inner layer as the canonical state for growth animation methods.
    this.uniforms = this.layerUniforms.inner;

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
    this.motionState = { ...GrowthRenderer.sharedMotionState };
    this._lastFrameAt = performance.now();
    this.imageTexture = null;
    this.nextImageTexture = null;
    this._growthTweenFrame = null;
    this._imageTransitionFrame = null;

    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add("growth-canvas");

    this.meshes = {};
    this.materials = {};
    this.geometries = {};
    ["outer", "inner"].forEach((layer) => {
      const geometry = new THREE.PlaneGeometry(2, 2, 72, 96);
      const material = new THREE.ShaderMaterial({
        vertexShader: GrowthRenderer.VERTEX_SHADER,
        fragmentShader: GrowthRenderer.FRAGMENT_SHADER,
        uniforms: this.layerUniforms[layer],
        depthWrite: false,
        depthTest: false,
        transparent: true,
        side: THREE.DoubleSide,
        blending: layer === "outer" ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const mesh = new THREE.Mesh(geometry, material);
      // Qwen images are opaque, so the additive shell is drawn after the core.
      mesh.renderOrder = layer === "inner" ? 1 : 2;
      this.geometries[layer] = geometry;
      this.materials[layer] = material;
      this.meshes[layer] = mesh;
      mesh.position.z = GrowthRenderer.LAYER_CONFIG[layer].z;
      this.scene.add(mesh);
    });
    this.mesh = this.meshes.inner;
    this._createPostProcessing();
    this._resize();

    this._animFrameId = null;
    this._animate = this._animate.bind(this);
    this._onResize = this._onResize.bind(this);
    window.addEventListener("resize", this._onResize);
    this._animate();
  }

  loadImage(url) {
    if (!this.webglSupported) return Promise.resolve();

    return this._loadTexture(url).then((texture) => {
      if (this.disposed) {
        texture.dispose();
        return;
      }
      if (this.imageTexture) this.imageTexture.dispose();
      this.imageTexture = texture;
      this.nextImageTexture = null;
      const imageWidth = texture.image?.naturalWidth || texture.image?.width || 1;
      const imageHeight = texture.image?.naturalHeight || texture.image?.height || 1;
      Object.values(this.layerUniforms).forEach((uniforms) => {
        uniforms.uImage.value = texture;
        uniforms.uNextImage.value = texture;
        uniforms.uHasImage.value = 1.0;
        uniforms.uHasNextImage.value = 0.0;
        uniforms.uImageMix.value = 0.0;
        uniforms.uTransitionGrowth.value = 0.0;
        uniforms.uImageResolution.value.set(imageWidth, imageHeight);
      });
    });
  }

  transitionToImage(url, durationMs = 3200, onStart = null) {
    if (!this.webglSupported || !this.imageTexture) return this.loadImage(url);
    if (this._imageTransitionFrame) cancelAnimationFrame(this._imageTransitionFrame);

    return this._loadTexture(url).then((texture) => {
      if (this.disposed) {
        texture.dispose();
        return;
      }
      if (this.nextImageTexture && this.nextImageTexture !== this.imageTexture) {
        this.nextImageTexture.dispose();
      }
      this.nextImageTexture = texture;
      const imageWidth = texture.image?.naturalWidth || texture.image?.width || 1;
      const imageHeight = texture.image?.naturalHeight || texture.image?.height || 1;
      Object.values(this.layerUniforms).forEach((uniforms) => {
        uniforms.uNextImage.value = texture;
        uniforms.uHasNextImage.value = 1.0;
        uniforms.uImageMix.value = 0.0;
        uniforms.uTransitionGrowth.value = 0.0;
        uniforms.uImageResolution.value.set(imageWidth, imageHeight);
      });
      if (typeof onStart === "function") onStart();

      const startedAt = performance.now();
      return new Promise((resolve) => {
        const step = (now) => {
          if (this.disposed) {
            texture.dispose();
            resolve();
            return;
          }
          const progress = Math.min(1, (now - startedAt) / Math.max(1, durationMs));
          const eased = GrowthRenderer.easeInOutSine(progress);
          this._setLayerUniformValue("uImageMix", eased);
          this._setLayerUniformValue("uTransitionGrowth", eased);

          if (progress < 1) {
            this._imageTransitionFrame = requestAnimationFrame(step);
            return;
          }

          this._imageTransitionFrame = null;
          const oldTexture = this.imageTexture;
          this.imageTexture = texture;
          this.nextImageTexture = null;
          Object.values(this.layerUniforms).forEach((uniforms) => {
            uniforms.uImage.value = texture;
            uniforms.uNextImage.value = texture;
            uniforms.uHasNextImage.value = 0.0;
            uniforms.uImageMix.value = 0.0;
            uniforms.uTransitionGrowth.value = 0.0;
          });
          if (oldTexture && oldTexture !== texture) oldTexture.dispose();
          resolve();
        };
        this._imageTransitionFrame = requestAnimationFrame(step);
      });
    });
  }

  _loadTexture(url) {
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

          texture.minFilter = THREE.LinearFilter;
          texture.magFilter = THREE.LinearFilter;
          texture.wrapS = THREE.ClampToEdgeWrapping;
          texture.wrapT = THREE.ClampToEdgeWrapping;
          resolve(texture);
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
    Object.values(this.layerUniforms).forEach((uniforms) => {
      uniforms.uColorOuter.value.set(primary);
      uniforms.uColorInner.value.set(secondary);
      uniforms.uColorCenter.value.set(palette[2] || "#F6FEFF");
    });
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
    this._setLayerUniformValue("uGrowth", 0.0);
    return this._animateGrowthTo(1.0, durationMs, GrowthRenderer.easeInOutSine).then(() => {
      this.hasPlayed = true;
    });
  }

  showFullBloom() {
    if (!this.webglSupported) return;
    this.animParams.growth = 1.0;
    this._setLayerUniformValue("uGrowth", 1.0);
    this.hasPlayed = true;
  }

  wither(durationMs = 1500) {
    if (!this.webglSupported) return Promise.resolve();
    return this._animateGrowthTo(0.0, durationMs, GrowthRenderer.easeInQuad);
  }

  reset() {
    this.animParams.growth = 0.0;
    if (this.webglSupported) this._setLayerUniformValue("uGrowth", 0.0);
    this.hasPlayed = false;
  }

  dispose() {
    this.disposed = true;
    if (this._animFrameId) cancelAnimationFrame(this._animFrameId);
    if (this._growthTweenFrame) cancelAnimationFrame(this._growthTweenFrame);
    if (this._imageTransitionFrame) cancelAnimationFrame(this._imageTransitionFrame);
    window.removeEventListener("resize", this._onResize);
    Object.assign(GrowthRenderer.sharedMotionState, this.motionState);

    if (this.webglSupported) {
      if (this.imageTexture) this.imageTexture.dispose();
      if (this.nextImageTexture && this.nextImageTexture !== this.imageTexture) this.nextImageTexture.dispose();
      Object.values(this.geometries || {}).forEach((geometry) => geometry.dispose());
      Object.values(this.materials || {}).forEach((material) => material.dispose());
      if (this.renderTarget) this.renderTarget.dispose();
      if (this.postGeometry) this.postGeometry.dispose();
      if (this.postMaterial) this.postMaterial.dispose();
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
    const now = performance.now();
    const deltaTime = Math.min(0.05, Math.max(0, (now - this._lastFrameAt) / 1000));
    this._lastFrameAt = now;
    const rhythm = this.uniforms.uRhythm.value;
    this.motionState.elapsed += deltaTime;
    this.motionState.innerOrbit += deltaTime * (0.3 + rhythm * 0.28);
    this.motionState.outerOrbit += deltaTime * 0.085;
    this.motionState.cameraOrbit += deltaTime * 0.24;
    this.motionState.innerField += deltaTime * (0.15 + rhythm * 0.38);
    this.motionState.outerField += deltaTime * (0.15 + rhythm * 0.38) * 0.38;
    Object.assign(GrowthRenderer.sharedMotionState, this.motionState);
    const t = this.motionState.elapsed;
    this._setLayerUniformValue("uTime", t);
    this._smoothAudioUniform("uEnergy", this.audioTarget.energy);
    this._smoothAudioUniform("uRhythm", this.audioTarget.rhythm);
    this._smoothAudioUniform("uTreble", this.audioTarget.treble);
    this._smoothAudioUniform("uBass", this.audioTarget.bass);
    this._smoothAudioUniform("uSoftness", this.audioTarget.softness);
    this._smoothAudioUniform("uBrightness", this.audioTarget.brightness);
    this._smoothAudioUniform("uDensity", this.audioTarget.density);
    this._smoothAudioUniform("uWarmth", this.audioTarget.warmth);

    const inner = this.meshes.inner;
    const outer = this.meshes.outer;
    if (inner && outer) {
      const activity = 0.45 + this.audioTarget.energy * 0.55;
      const innerOrbit = this.motionState.innerOrbit;
      inner.rotation.x = Math.sin(innerOrbit) * 0.105 * activity;
      inner.rotation.y = Math.cos(innerOrbit) * 0.15 * activity;
      inner.rotation.z = Math.sin(innerOrbit * 0.37) * 0.04;
      inner.position.x = Math.sin(innerOrbit * 0.73) * 0.048 * activity;
      inner.position.y = Math.cos(innerOrbit * 0.73) * 0.038 * activity;

      const outerOrbit = this.motionState.outerOrbit;
      outer.rotation.x = Math.sin(outerOrbit) * 0.012;
      outer.rotation.y = Math.cos(outerOrbit) * 0.016;
      outer.rotation.z = Math.sin(outerOrbit * 0.41) * 0.006;
      outer.position.x = Math.sin(outerOrbit * 0.67) * 0.007;
      outer.position.y = Math.cos(outerOrbit * 0.67) * 0.005;

      const horizontalRange = Math.min(0.14, this.camera.aspect * 0.15);
      const cameraEnergy = 0.72 + this.audioTarget.energy * 0.28;
      const cameraOrbit = this.motionState.cameraOrbit;
      this.camera.position.x = Math.sin(cameraOrbit) * horizontalRange * cameraEnergy;
      this.camera.position.y = Math.cos(cameraOrbit) * 0.085 * cameraEnergy;
      this.camera.position.z = 3.0 + Math.sin(t * 0.072) * 0.23;
      this.cameraTarget.set(
        Math.sin(t * 0.081) * 0.04,
        Math.cos(t * 0.067) * 0.03,
        Math.sin(t * 0.059) * 0.04
      );
      this.camera.lookAt(this.cameraTarget);
      this.camera.fov = 45 + Math.sin(t * 0.061) * 2.8;
      this.camera.updateProjectionMatrix();
    }

    this.layerUniforms.inner.uOrbitPhase.value = this.motionState.innerField;
    this.layerUniforms.outer.uOrbitPhase.value = this.motionState.outerField;

    if (this.renderTarget && this.postScene) {
      this.postUniforms.uTime.value = t;
      this.postUniforms.uEnergy.value += (this.audioTarget.energy - this.postUniforms.uEnergy.value) * 0.08;
      this.postUniforms.uBrightness.value += (this.audioTarget.brightness - this.postUniforms.uBrightness.value) * 0.08;
      this.renderer.setRenderTarget(this.renderTarget);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.postScene, this.postCamera);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  _createPostProcessing() {
    this.renderTarget = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postUniforms = {
      uScene: { value: this.renderTarget.texture },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uEnergy: { value: 0.2 },
      uBrightness: { value: 0.45 },
    };
    this.postMaterial = new THREE.ShaderMaterial({
      uniforms: this.postUniforms,
      vertexShader: GrowthRenderer.POST_VERTEX_SHADER,
      fragmentShader: GrowthRenderer.POST_FRAGMENT_SHADER,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });
    this.postGeometry = new THREE.PlaneGeometry(2, 2);
    this.postQuad = new THREE.Mesh(this.postGeometry, this.postMaterial);
    this.postScene.add(this.postQuad);
  }

  _smoothAudioUniform(name, target) {
    Object.values(this.layerUniforms).forEach((uniforms) => {
      const uniform = uniforms[name];
      if (uniform) uniform.value += (target - uniform.value) * 0.08;
    });
  }

  _createLayerUniforms(config) {
    return {
      uTime: { value: 0.0 },
      uGrowth: { value: 0.0 },
      uResolution: { value: new THREE.Vector2(this.container.clientWidth, this.container.clientHeight) },
      uViewportAspect: { value: 1.0 },
      uImageResolution: { value: new THREE.Vector2(1, 1) },
      uImage: { value: null },
      uNextImage: { value: null },
      uHasImage: { value: 0.0 },
      uHasNextImage: { value: 0.0 },
      uImageMix: { value: 0.0 },
      uTransitionGrowth: { value: 0.0 },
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
      uLayerAlpha: { value: config.alpha },
      uLayerScale: { value: config.scale },
      uFlowMul: { value: config.flowMul },
      uSpeedMul: { value: config.speedMul },
      uRefractionMul: { value: config.refractionMul },
      uHighlightMul: { value: config.highlightMul },
      uGlowMul: { value: config.glowMul },
      uDriftMul: { value: config.driftMul },
      uTint: { value: new THREE.Color(config.tint) },
      uTintStrength: { value: config.tintStrength },
      uIsOuter: { value: config.isOuter ? 1.0 : 0.0 },
      uDeformation: { value: config.deformation },
      uOrbitMul: { value: config.orbitMul },
      uOrbitPhase: { value: 0.0 },
    };
  }

  _setLayerUniformValue(name, value) {
    Object.values(this.layerUniforms).forEach((uniforms) => {
      if (uniforms[name]) uniforms[name].value = value;
    });
  }

  _resize() {
    if (!this.webglSupported) return;
    const w = this.container.clientWidth || window.innerWidth || 400;
    const h = this.container.clientHeight || window.innerHeight || 700;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
    Object.values(this.layerUniforms).forEach((uniforms) => {
      uniforms.uResolution.value.set(w, h);
      uniforms.uViewportAspect.value = this.camera.aspect;
    });
    if (this.renderTarget && this.postUniforms) {
      const drawingSize = new THREE.Vector2();
      this.renderer.getDrawingBufferSize(drawingSize);
      this.renderTarget.setSize(drawingSize.x, drawingSize.y);
      this.postUniforms.uResolution.value.copy(drawingSize);
    }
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
        this._setLayerUniformValue("uGrowth", value);

        if (t < 1) {
          this._growthTweenFrame = requestAnimationFrame(step);
        } else {
          this._growthTweenFrame = null;
          this.animParams.growth = target;
          this._setLayerUniformValue("uGrowth", target);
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

GrowthRenderer.sharedMotionState = {
  elapsed: 0,
  innerOrbit: 0,
  outerOrbit: 0,
  cameraOrbit: 0,
  innerField: 0,
  outerField: 0,
};

GrowthRenderer.LAYER_CONFIG = {
  outer: {
    alpha: 0.16,
    scale: 1.08,
    z: -0.12,
    deformation: 0.105,
    orbitMul: 0.34,
    flowMul: 0.6,
    speedMul: 0.56,
    refractionMul: 0.54,
    highlightMul: 0.56,
    glowMul: 1.16,
    driftMul: 0.58,
    tint: "#cddfff",
    tintStrength: 0.12,
    isOuter: true,
  },
  inner: {
    alpha: 0.92,
    scale: 0.98,
    z: 0.06,
    deformation: 0.3,
    orbitMul: 1.0,
    flowMul: 1.7,
    speedMul: 1.32,
    refractionMul: 1.65,
    highlightMul: 1.26,
    glowMul: 1.0,
    driftMul: 1.0,
    tint: "#fff0e1",
    tintStrength: 0.06,
    isOuter: false,
  },
};

GrowthRenderer.VERTEX_SHADER = `
  precision highp float;

  varying vec2 vUv;
  varying float vDepthMotion;

  uniform float uTime;
  uniform float uGrowth;
  uniform float uEnergy;
  uniform float uRhythm;
  uniform float uBass;
  uniform float uFlowMul;
  uniform float uSpeedMul;
  uniform float uLayerScale;
  uniform float uViewportAspect;
  uniform float uDeformation;
  uniform float uOrbitMul;
  uniform float uOrbitPhase;

  float vertexHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float vertexNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(vertexHash(i), vertexHash(i + vec2(1.0, 0.0)), u.x),
      mix(vertexHash(i + vec2(0.0, 1.0)), vertexHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float vertexFbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 5; i++) {
      value += amplitude * vertexNoise(p);
      p *= 2.03;
      amplitude *= 0.5;
    }
    return value;
  }

  vec2 vertexRotate(vec2 p, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return mat2(c, -s, s, c) * p;
  }

  void main() {
    vUv = uv;
    vec3 pos = position;
    float t = uTime * uSpeedMul;
    float growth = smoothstep(0.0, 1.0, uGrowth);
    float orbitPhase = uOrbitPhase * 0.82;
    vec2 orbitUv = vertexRotate(uv - 0.5, orbitPhase) + 0.5;
    vec2 orbitUvFine = vertexRotate(uv - 0.5, -orbitPhase * 0.618) + 0.5;

    float large = vertexFbm(orbitUv * 2.1 + vec2(t * 0.1, -t * 0.07));
    float medium = vertexFbm(orbitUvFine * 5.2 + vec2(-t * 0.08, t * 0.13));
    float fine = vertexFbm(orbitUv * 10.5 + vec2(t * 0.045, t * 0.035));
    float wave = sin((uv.x * 2.4 + uv.y * 1.7) * 6.2831 + t * (0.38 + uRhythm * 1.8));
    float displacement =
      (large - 0.5) * (0.72 + uBass * 0.45) +
      (medium - 0.5) * (0.34 + uRhythm * 0.34) +
      (fine - 0.5) * (0.12 + uEnergy * 0.2) +
      wave * (0.05 + uEnergy * 0.07);

    float deformation = uDeformation * (0.28 + growth * 0.72) * (0.72 + uFlowMul * 0.28);
    pos.z += displacement * deformation;
    pos.x += (large - 0.5) * deformation * 0.5;
    pos.y += (medium - 0.5) * deformation * 0.62;

    float coverScale = 1.72 * uLayerScale;
    pos.x *= uViewportAspect * coverScale;
    pos.y *= coverScale;
    vDepthMotion = displacement;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

GrowthRenderer.FRAGMENT_SHADER = `
  precision highp float;

  uniform float uTime;
  uniform float uGrowth;
  uniform vec2 uResolution;
  uniform vec2 uImageResolution;
  uniform sampler2D uImage;
  uniform sampler2D uNextImage;
  uniform float uHasImage;
  uniform float uHasNextImage;
  uniform float uImageMix;
  uniform float uTransitionGrowth;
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
  uniform float uLayerAlpha;
  uniform float uLayerScale;
  uniform float uFlowMul;
  uniform float uSpeedMul;
  uniform float uRefractionMul;
  uniform float uHighlightMul;
  uniform float uGlowMul;
  uniform float uDriftMul;
  uniform vec3 uTint;
  uniform float uTintStrength;
  uniform float uIsOuter;
  uniform float uOrbitMul;
  uniform float uOrbitPhase;

  varying vec2 vUv;
  varying float vDepthMotion;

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

  vec2 rotateField(vec2 p, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return mat2(c, -s, s, c) * p;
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

  vec4 sampleImagePair(vec2 uv, float blend) {
    return mix(texture2D(uImage, uv), texture2D(uNextImage, uv), blend);
  }

  void main() {
    if (uHasImage < 0.5) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec2 uv = vUv;
    float driftTime = uTime * uDriftMul;
    uv.x += sin(driftTime * 0.11) * 0.004 * uDriftMul;
    uv.y += cos(driftTime * 0.09) * 0.003 * uDriftMul;
    vec2 centered = uv - vec2(uSeedX, 0.10);
    float layerTime = uTime * uSpeedMul;
    float orbitPhase = uOrbitPhase;
    float breath = 1.0 + sin(layerTime * (0.65 + uRhythm * 2.2)) * 0.018 * (0.45 + uEnergy) * uFlowMul;
    vec2 breathUv = (uv - 0.5) / breath + 0.5;
    vec2 orbitUv = rotateField(breathUv - 0.5, orbitPhase) + 0.5;
    vec2 counterOrbitUv = rotateField(breathUv - 0.5, -orbitPhase * 0.618) + 0.5;

    float growth = smoothstep(0.0, 1.0, uGrowth);
    float n1 = fbm(vec2(orbitUv.x * 3.4, orbitUv.y * 2.6 - layerTime * (0.055 + uRhythm * 0.05)));
    float n2 = fbm(vec2(counterOrbitUv.x * 9.0 + 4.0, counterOrbitUv.y * 7.0 + layerTime * (0.08 + uTreble * 0.09)));
    float transitionFront = breathUv.y - (uTransitionGrowth * 1.26 - 0.10);
    transitionFront += (n1 - 0.5) * 0.18 + (n2 - 0.5) * 0.055;
    float transitionReveal = smoothstep(0.045, -0.035, transitionFront);
    transitionReveal = max(transitionReveal, smoothstep(0.72, 0.99, uTransitionGrowth));
    float textureBlend = uHasNextImage * uImageMix * transitionReveal;

    vec2 flow = vec2(
      sin(breathUv.y * 16.0 + layerTime * (0.22 + uRhythm * 1.8)) * (0.002 + uEnergy * 0.010),
      cos(breathUv.x * 12.0 + layerTime * (0.18 + uBass * 1.1)) * (0.0015 + uBass * 0.008)
    );
    flow += (vec2(n1, n2) - 0.5) * (0.006 + uEnergy * 0.024 + (1.0 - uSoftness) * 0.018);
    vec2 radial = breathUv - 0.5;
    vec2 tangent = normalize(vec2(-radial.y, radial.x) + vec2(0.0001));
    flow += tangent * (0.003 + uEnergy * 0.011) * uOrbitMul * (0.45 + n1 * 0.55);
    float refraction = (0.72 + uBrightness * 0.42 + uEnergy * 0.34) * uRefractionMul;
    vec2 imgUv = coverUv(breathUv + flow * growth * uFlowMul * refraction);
    float imageBounds =
      smoothstep(-0.015, 0.018, imgUv.x) *
      smoothstep(-0.015, 0.018, imgUv.y) *
      smoothstep(-0.015, 0.018, 1.0 - imgUv.x) *
      smoothstep(-0.015, 0.018, 1.0 - imgUv.y);
    imgUv = clamp(imgUv, vec2(0.001), vec2(0.999));
    vec2 chromaOffset = (imgUv - 0.5) * (0.0012 + uTreble * 0.0022 + uEnergy * 0.0012) * uRefractionMul;
    vec4 texCenter = sampleImagePair(imgUv, textureBlend);
    vec4 tex = vec4(
      sampleImagePair(clamp(imgUv + chromaOffset, vec2(0.001), vec2(0.999)), textureBlend).r,
      texCenter.g,
      sampleImagePair(clamp(imgUv - chromaOffset, vec2(0.001), vec2(0.999)), textureBlend).b,
      texCenter.a
    );
    vec2 baseImgUv = clamp(coverUv(vUv), vec2(0.001), vec2(0.999));
    vec4 baseTex = sampleImagePair(baseImgUv, textureBlend);
    tex = mix(baseTex, tex, imageBounds);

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
    float pulse = 0.82 + 0.18 * sin(layerTime * (1.0 + uRhythm * 4.5));
    float membrane = smoothstep(0.18, 0.78, fbm(breathUv * vec2(5.0, 7.5) + layerTime * 0.035));
    vec3 warmGlow = mix(vec3(0.45, 0.78, 1.0), vec3(1.0, 0.58, 0.24), uWarmth);
    color = mix(color, color * uTint, uTintStrength);
    color = mix(color, color * (1.08 + uBrightness * 0.2) + uColorInner * 0.10, smoothstep(0.02, 0.88, reveal));
    color += (uColorCenter * 1.2 + uColorOuter * 0.45) * edge * (0.45 + 0.35 * pulse) * uHighlightMul;
    color += warmGlow * membrane * (0.025 + uEnergy * 0.10 + uBrightness * 0.08) * growth * uGlowMul;
    color += vec3(0.55, 0.85, 1.0) * uTreble * (0.04 + 0.16 * membrane) * growth * uHighlightMul;

    float surface = fbm(breathUv * 6.0 + vec2(layerTime * 0.08, -layerTime * 0.06));
    float surfaceX = fbm((breathUv + vec2(0.006, 0.0)) * 6.0 + vec2(layerTime * 0.08, -layerTime * 0.06));
    float surfaceY = fbm((breathUv + vec2(0.0, 0.006)) * 6.0 + vec2(layerTime * 0.08, -layerTime * 0.06));
    vec3 glassNormal = normalize(vec3((surface - surfaceX) * 9.0, (surface - surfaceY) * 9.0, 1.0));
    float fresnel = pow(1.0 - clamp(glassNormal.z, 0.0, 1.0), 2.35);
    vec2 redLightPos = vec2(0.5 + sin(layerTime * 0.31) * 0.34, 0.5 + cos(layerTime * 0.23) * 0.3);
    vec2 blueLightPos = vec2(0.5 + cos(layerTime * 0.19) * 0.38, 0.5 + sin(layerTime * 0.27) * 0.32);
    float redLight = exp(-distance(breathUv, redLightPos) * (8.5 - uEnergy * 2.0));
    float blueLight = exp(-distance(breathUv, blueLightPos) * (9.0 - uTreble * 2.0));
    color += vec3(1.0, 0.1, 0.08) * redLight * (0.05 + uEnergy * 0.28) * uHighlightMul;
    color += vec3(0.18, 0.45, 1.0) * blueLight * (0.035 + uTreble * 0.18) * uHighlightMul;
    color += mix(uTint, vec3(1.0), 0.35) * fresnel * (0.18 + uBrightness * 0.35) * uGlowMul;
    color *= 0.94 + vDepthMotion * 0.16 + uBrightness * 0.08;

    // Seed glow before the image becomes readable.
    float seed = smoothstep(0.12, 0.0, length(centered * vec2(1.2, 2.2))) * (1.0 - smoothstep(0.08, 0.34, growth));
    color += (uColorInner * 0.9 + uColorCenter * 0.55) * seed;

    float alpha = clamp(reveal * tex.a + seed * 0.75 + edge * 0.55, 0.0, 1.0);
    float subjectLight = max(max(tex.r, tex.g), tex.b);
    vec2 edgeStep = vec2(2.2) / max(uImageResolution, vec2(1.0));
    vec3 edgeSampleX = sampleImagePair(clamp(imgUv + vec2(edgeStep.x, 0.0), vec2(0.001), vec2(0.999)), textureBlend).rgb;
    vec3 edgeSampleY = sampleImagePair(clamp(imgUv + vec2(0.0, edgeStep.y), vec2(0.001), vec2(0.999)), textureBlend).rgb;
    float edgeLightX = max(max(edgeSampleX.r, edgeSampleX.g), edgeSampleX.b);
    float edgeLightY = max(max(edgeSampleY.r, edgeSampleY.g), edgeSampleY.b);
    float contour = clamp((abs(subjectLight - edgeLightX) + abs(subjectLight - edgeLightY)) * 4.5, 0.0, 1.0);
    float outerSubjectMask = smoothstep(0.04, 0.5, subjectLight);
    float shellMask = clamp(0.12 + outerSubjectMask * 0.42 + contour * 0.72, 0.0, 1.0);
    alpha *= mix(1.0, shellMask, uIsOuter);
    color = mix(color, color * 0.58 + uTint * contour * 0.22, uIsOuter);
    gl_FragColor = vec4(color, alpha * uLayerAlpha);
  }
`;

GrowthRenderer.POST_VERTEX_SHADER = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position, 1.0);
  }
`;

GrowthRenderer.POST_FRAGMENT_SHADER = `
  precision highp float;

  uniform sampler2D uScene;
  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uEnergy;
  uniform float uBrightness;

  varying vec2 vUv;

  vec3 brightPart(vec3 color) {
    float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float contribution = smoothstep(0.68, 1.05, luminance);
    return color * contribution;
  }

  void main() {
    vec2 uv = vUv;
    vec2 direction = uv - 0.5;
    float chromatic = 0.00065 + uEnergy * 0.00085;
    vec4 center = texture2D(uScene, uv);
    vec3 color = vec3(
      texture2D(uScene, clamp(uv + direction * chromatic, vec2(0.001), vec2(0.999))).r,
      center.g,
      texture2D(uScene, clamp(uv - direction * chromatic, vec2(0.001), vec2(0.999))).b
    );

    vec2 px = 1.0 / max(uResolution, vec2(1.0));
    vec3 bloom = vec3(0.0);
    bloom += brightPart(texture2D(uScene, uv + vec2(px.x * 4.0, 0.0)).rgb);
    bloom += brightPart(texture2D(uScene, uv - vec2(px.x * 4.0, 0.0)).rgb);
    bloom += brightPart(texture2D(uScene, uv + vec2(0.0, px.y * 4.0)).rgb);
    bloom += brightPart(texture2D(uScene, uv - vec2(0.0, px.y * 4.0)).rgb);
    bloom += brightPart(texture2D(uScene, uv + px * 8.0).rgb);
    bloom += brightPart(texture2D(uScene, uv - px * 8.0).rgb);
    bloom += brightPart(texture2D(uScene, uv + vec2(px.x * 8.0, -px.y * 8.0)).rgb);
    bloom += brightPart(texture2D(uScene, uv + vec2(-px.x * 8.0, px.y * 8.0)).rgb);
    bloom *= 0.125;

    float bloomStrength = 0.08 + uBrightness * 0.1 + uEnergy * 0.08;
    color += bloom * bloomStrength;
    color *= 0.985 + sin(uTime * 0.42) * 0.015;
    color = color / (vec3(1.0) + color * 0.22);
    gl_FragColor = vec4(color, center.a);
  }
`;
