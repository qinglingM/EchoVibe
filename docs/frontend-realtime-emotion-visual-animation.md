下面是**方案二：前端实时动效实现文档**。
目标是：**你现在只有一张生成图，把它在网页/App 里做成类似你视频里的“半透明玻璃情绪体缓慢流动、折射、呼吸、粒子漂浮”的效果。**

---

# VibeEcho 情绪图动态化实现方案

## 0. 目标效果

输入：

```text
一张 AI 生成的抽象情绪图 PNG / JPG
```

输出：

```text
一个可实时动起来的 Radar 视觉主体
```

视觉表现：

```text
- 图片主体缓慢呼吸
- 边缘轻微流动
- 内部有液态折射感
- 高光轻微闪动
- 粒子漂浮
- 画面有 Bloom 发光
- 可被音频 JSON 参数控制
```

最终结构：

```text
AI 生成图片
+
Three.js / WebGL Shader
+
粒子系统
+
Bloom 后处理
+
音频 JSON 参数驱动
```

---

# 1. 技术选型

你现在是 Web 项目，推荐：

```bash
three
@react-three/fiber
@react-three/drei
@react-three/postprocessing
postprocessing
```

安装：

```bash
npm install three @react-three/fiber @react-three/drei @react-three/postprocessing postprocessing
```

---

# 2. 文件结构建议

假设你的项目是 React / Vite：

```text
src/
  components/
    RadarVisual/
      RadarVisual.jsx
      EmotionalImagePlane.jsx
      FloatingParticles.jsx
      shaders/
        emotionalImageMaterial.js
  assets/
    emotional/
      sample.png
```

---

# 3. 整体渲染结构

页面里放一个 WebGL Canvas。

```jsx
import { Canvas } from "@react-three/fiber";
import { EffectComposer, Bloom, ChromaticAberration } from "@react-three/postprocessing";
import EmotionalImagePlane from "./EmotionalImagePlane";
import FloatingParticles from "./FloatingParticles";

export default function RadarVisual({ imageUrl, audioState }) {
  return (
    <div className="radar-visual">
      <Canvas
        camera={{ position: [0, 0, 5], fov: 45 }}
        gl={{ alpha: true, antialias: true }}
      >
        <color attach="background" args={["#05070d"]} />

        <ambientLight intensity={0.6} />
        <pointLight position={[0, 1.5, 3]} intensity={1.8} color="#ffd6b8" />

        <EmotionalImagePlane imageUrl={imageUrl} audioState={audioState} />

        <FloatingParticles audioState={audioState} />

        <EffectComposer>
          <Bloom
            intensity={1.4}
            luminanceThreshold={0.12}
            luminanceSmoothing={0.7}
          />
          <ChromaticAberration offset={[0.0012, 0.0012]} />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
```

CSS：

```css
.radar-visual {
  width: 100vw;
  height: 100vh;
  background: radial-gradient(circle at center, #111827 0%, #030712 75%);
  overflow: hidden;
}
```

---

# 4. 核心层：把图片变成“会流动的情绪体”

## EmotionalImagePlane.jsx

这个组件负责显示你的 AI 生成图，并给它加：

```text
- 缓慢缩放
- 微旋转
- noise 位移
- 透明边缘
- 发光感
```

```jsx
import * as THREE from "three";
import { useFrame, useLoader } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { emotionalVertexShader, emotionalFragmentShader } from "./shaders/emotionalImageMaterial";

export default function EmotionalImagePlane({ imageUrl, audioState }) {
  const meshRef = useRef();
  const texture = useLoader(THREE.TextureLoader, imageUrl);

  const uniforms = useMemo(() => ({
    uTexture: { value: texture },
    uTime: { value: 0 },

    uEnergy: { value: 0.2 },
    uRhythm: { value: 0.2 },
    uTreble: { value: 0.2 },
    uBass: { value: 0.2 },
    uSoftness: { value: 0.8 },
    uBrightness: { value: 0.5 },

    uDistortionStrength: { value: 0.08 },
    uAlpha: { value: 1.0 },
    uGlow: { value: 1.0 }
  }), [texture]);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    uniforms.uTime.value = t;

    const soundEnergy = audioState?.soundEnergy ?? 0.2;
    const rhythmDensity = audioState?.rhythmDensity ?? 0.2;
    const trebleIntensity = audioState?.trebleIntensity ?? 0.2;
    const bassIntensity = audioState?.bassIntensity ?? 0.2;
    const softness = audioState?.softness ?? 0.8;
    const brightness = audioState?.brightness ?? 0.5;

    uniforms.uEnergy.value = THREE.MathUtils.lerp(
      uniforms.uEnergy.value,
      soundEnergy,
      0.08
    );

    uniforms.uRhythm.value = THREE.MathUtils.lerp(
      uniforms.uRhythm.value,
      rhythmDensity,
      0.08
    );

    uniforms.uTreble.value = THREE.MathUtils.lerp(
      uniforms.uTreble.value,
      trebleIntensity,
      0.08
    );

    uniforms.uBass.value = THREE.MathUtils.lerp(
      uniforms.uBass.value,
      bassIntensity,
      0.08
    );

    uniforms.uSoftness.value = THREE.MathUtils.lerp(
      uniforms.uSoftness.value,
      softness,
      0.08
    );

    uniforms.uBrightness.value = THREE.MathUtils.lerp(
      uniforms.uBrightness.value,
      brightness,
      0.08
    );

    const breath = 1 + Math.sin(t * (0.8 + rhythmDensity * 2.5)) * 0.02 * (0.5 + soundEnergy);
    meshRef.current.scale.setScalar(2.75 * breath);

    meshRef.current.rotation.z = Math.sin(t * 0.18) * 0.035;
  });

  return (
    <mesh ref={meshRef}>
      <planeGeometry args={[2.6, 3.6, 160, 220]} />
      <shaderMaterial
        transparent
        depthWrite={false}
        uniforms={uniforms}
        vertexShader={emotionalVertexShader}
        fragmentShader={emotionalFragmentShader}
        blending={THREE.AdditiveBlending}
      />
    </mesh>
  );
}
```

---

# 5. Shader：让图片边缘流动、像透明膜

## emotionalImageMaterial.js

```js
export const emotionalVertexShader = `
  varying vec2 vUv;

  uniform float uTime;
  uniform float uEnergy;
  uniform float uRhythm;
  uniform float uBass;
  uniform float uSoftness;
  uniform float uDistortionStrength;

  float noise(vec2 p) {
    return sin(p.x * 12.0 + uTime * 0.7) *
           sin(p.y * 10.0 + uTime * 0.5);
  }

  void main() {
    vUv = uv;

    vec3 pos = position;

    float n1 = noise(uv * 2.0);
    float n2 = noise(uv * 5.0);

    float distortion =
      uDistortionStrength *
      (0.4 + uEnergy * 0.8 + uRhythm * 0.6);

    pos.z += (n1 * 0.08 + n2 * 0.025) * distortion;
    pos.x += sin(uv.y * 10.0 + uTime * (0.25 + uRhythm)) * 0.015 * uEnergy;
    pos.y += cos(uv.x * 8.0 + uTime * (0.2 + uBass)) * 0.012 * uBass;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

export const emotionalFragmentShader = `
  uniform sampler2D uTexture;
  uniform float uTime;
  uniform float uEnergy;
  uniform float uRhythm;
  uniform float uTreble;
  uniform float uSoftness;
  uniform float uBrightness;
  uniform float uAlpha;
  uniform float uGlow;

  varying vec2 vUv;

  float edgeMask(vec2 uv) {
    float dist = distance(uv, vec2(0.5));
    return smoothstep(0.72, 0.25, dist);
  }

  float wave(vec2 uv) {
    return sin((uv.y * 18.0 + uv.x * 8.0) + uTime * (1.0 + uRhythm * 4.0));
  }

  void main() {
    vec2 uv = vUv;

    float w = wave(uv) * 0.006 * (0.3 + uEnergy + uRhythm);
    uv.x += w;
    uv.y += sin(uv.x * 12.0 + uTime * 0.6) * 0.004 * (1.0 - uSoftness + uTreble);

    vec4 tex = texture2D(uTexture, uv);

    float mask = edgeMask(vUv);

    float pulse = 0.85 + 0.15 * sin(uTime * (1.2 + uRhythm * 5.0));

    vec3 color = tex.rgb;

    color += color * uGlow * 0.35 * pulse;
    color += vec3(1.0, 0.72, 0.45) * uEnergy * 0.18;
    color += vec3(0.5, 0.8, 1.0) * uTreble * 0.14;

    float alpha = tex.a;
    alpha *= mask;
    alpha *= 0.88 + uBrightness * 0.25;

    gl_FragColor = vec4(color, alpha * uAlpha);
  }
`;
```

---

# 6. 粒子层：模拟视频里的漂浮光点

## FloatingParticles.jsx

```jsx
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";

export default function FloatingParticles({ audioState }) {
  const pointsRef = useRef();

  const count = 900;

  const { positions, colors } = useMemo(() => {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;

      positions[i3] = (Math.random() - 0.5) * 5.5;
      positions[i3 + 1] = (Math.random() - 0.5) * 7.5;
      positions[i3 + 2] = (Math.random() - 0.5) * 1.5;

      const warm = Math.random();

      colors[i3] = warm > 0.45 ? 1.0 : 0.35;
      colors[i3 + 1] = warm > 0.45 ? 0.55 : 0.85;
      colors[i3 + 2] = warm > 0.45 ? 0.25 : 1.0;
    }

    return { positions, colors };
  }, []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;

    const energy = audioState?.soundEnergy ?? 0.2;
    const rhythm = audioState?.rhythmDensity ?? 0.2;
    const treble = audioState?.trebleIntensity ?? 0.2;

    const material = pointsRef.current.material;

    material.size = 0.015 + treble * 0.035;
    material.opacity = 0.35 + energy * 0.45 + rhythm * 0.25;

    pointsRef.current.rotation.z = t * 0.015;
    pointsRef.current.rotation.y = Math.sin(t * 0.2) * 0.08;
  });

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          count={count}
          array={positions}
          itemSize={3}
        />
        <bufferAttribute
          attach="attributes-color"
          count={count}
          array={colors}
          itemSize={3}
        />
      </bufferGeometry>

      <pointsMaterial
        vertexColors
        transparent
        depthWrite={false}
        size={0.025}
        opacity={0.45}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}
```

---

# 7. 音频 JSON 怎么控制画面

你的 JSON 里这些字段直接映射到动效：

```js
const audioState = {
  soundEnergy: json.sound_profile.energy,
  rhythmDensity: json.sound_profile.rhythm_density,
  trebleIntensity: json.sound_profile.treble_intensity,
  bassIntensity: json.sound_profile.bass_intensity,
  brightness: json.sound_profile.brightness,
  softness: json.emotional_profile.softness,
  warmth: json.emotional_profile.warmth,
  density: json.emotional_profile.density
};
```

对应关系：

| JSON 参数            | 控制效果           |
| ------------------ | -------------- |
| `energy`           | 主体呼吸幅度、亮度、形变强度 |
| `rhythm_density`   | 呼吸速度、闪烁频率、粒子节奏 |
| `bass_intensity`   | 大幅慢形变、下部厚重感    |
| `treble_intensity` | 细光点、高光闪动、边缘细节  |
| `brightness`       | Bloom 亮度、高光强度  |
| `softness`         | 扰动是否柔和         |
| `warmth`           | 后续可以做色温偏移      |
| `density`          | 粒子数量/透明层复杂度    |

---

# 8. 你现在只有一张图时怎么接入

比如你把图放在：

```text
/public/emotional/fresh.png
```

页面调用：

```jsx
import RadarVisual from "./components/RadarVisual/RadarVisual";

const audioState = {
  soundEnergy: 0.7,
  rhythmDensity: 0.6,
  trebleIntensity: 0.4,
  bassIntensity: 0.3,
  brightness: 0.7,
  softness: 0.75,
  warmth: 0.6,
  density: 0.5
};

export default function App() {
  return (
    <RadarVisual
      imageUrl="/emotional/fresh.png"
      audioState={audioState}
    />
  );
}
```

---

# 9. 如何接你实时麦克风数据

你现在已经有本地 JSON 了。
只需要每次更新时把它传给组件。

例如：

```jsx
const [audioState, setAudioState] = useState(defaultAudioState);

useEffect(() => {
  window.addEventListener("vibeecho-audio-update", (e) => {
    const json = e.detail;

    setAudioState({
      soundEnergy: json.sound_profile.energy,
      rhythmDensity: json.sound_profile.rhythm_density,
      trebleIntensity: json.sound_profile.treble_intensity,
      bassIntensity: json.sound_profile.bass_intensity,
      brightness: json.sound_profile.brightness,
      softness: json.emotional_profile.softness,
      warmth: json.emotional_profile.warmth,
      density: json.emotional_profile.density
    });
  });
}, []);
```

如果你现在是直接函数回调，也可以：

```js
onAudioJsonUpdate((json) => {
  setAudioState(mapJsonToAudioState(json));
});
```

---

# 10. 根据不同声音调动效

## 快节奏歌

```js
{
  soundEnergy: 0.85,
  rhythmDensity: 0.82,
  trebleIntensity: 0.55,
  bassIntensity: 0.4,
  brightness: 0.8,
  softness: 0.35,
  warmth: 0.8,
  density: 0.75
}
```

效果：

```text
- 呼吸更快
- 粒子更亮更多
- 图片扰动更强
- Bloom 更强
- 旋转略明显
```

## 猫叫 / 柔软亲密

```js
{
  soundEnergy: 0.25,
  rhythmDensity: 0.15,
  trebleIntensity: 0.25,
  bassIntensity: 0.15,
  brightness: 0.45,
  softness: 0.9,
  warmth: 0.85,
  density: 0.2
}
```

效果：

```text
- 呼吸慢
- 粒子少
- 光更暖
- 形变更柔
```

## 尖锐声音

```js
{
  soundEnergy: 0.7,
  rhythmDensity: 0.55,
  trebleIntensity: 0.9,
  bassIntensity: 0.1,
  brightness: 0.9,
  softness: 0.2,
  warmth: 0.25,
  density: 0.65
}
```

效果：

```text
- 边缘扰动更细
- 粒子更尖锐
- 高光闪动明显
- 色彩偏冷亮
```

---

# 11. 如果想更像视频里的 3D 玻璃球体

你后面可以升级成 3D 版本。

做法：

```text
图片纹理
↓
贴到 sphere / blob mesh / custom geometry 上
↓
MeshTransmissionMaterial
↓
环境光 + Bloom
↓
slow rotation
```

但你现在这张图是非球体抽象形态，我建议先不要做球体。
先用 plane shader 做“动态情绪图”，更符合你现在的抽象视觉方向。

---

# 12. MVP 版本你只需要做这 5 件事

按顺序来：

## 第 1 步

安装依赖：

```bash
npm install three @react-three/fiber @react-three/drei @react-three/postprocessing postprocessing
```

## 第 2 步

新建：

```text
RadarVisual.jsx
EmotionalImagePlane.jsx
FloatingParticles.jsx
emotionalImageMaterial.js
```

## 第 3 步

把生成图放到：

```text
/public/emotional/sample.png
```

## 第 4 步

用固定 audioState 跑起来。

先不要接麦克风。

## 第 5 步

确认效果出来以后，再把你的实时 JSON 接进去。

---

# 13. 最终你会得到的效果

你现在的一张静态图，会变成：

```text
- 会轻微呼吸
- 会有液态折射
- 边缘有微弱流动
- 粒子在周围漂浮
- 高光跟着节奏闪
- 快歌时更强烈
- 柔软声音时更慢更温柔
```

这就是你要的视频效果的前端实现版。

---

# 14. 注意

不要一上来做太复杂。

你第一版只要做到：

```text
图片轻微动
粒子动
Bloom 发光
音频控制强弱
```

就已经能让你的产品从“图片展示”变成“声音情绪生命体”。
