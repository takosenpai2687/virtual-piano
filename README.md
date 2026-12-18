<a id="english"></a>

# Virtual Piano

[English](#english) · [中文](#chinese)

Play a full **88-key 3D concert piano** in your browser or load any MIDI file to watch two procedurally animated PBR hands perform it over a real-time WebGL2 fluid, electric-arc, and stardust stage.

[Play Live](https://tako-piano.netlify.app/) · [Watch Hands in Motion](screenshots/unravel-hands.mp4) · [Run Locally](#run-locally)

![Right-hand B♭ octave in Unravel on the 88-key 3D piano with viscous twilight fluid swirls, crackling electric-arc keyboard edge, stardust flares, and ice-crystal glittering note bars.](screenshots/unravel-right-octave.png)

**Unravel · Animenz arrangement · 3:29.091** — Left hand voices A3–D4–F4 while the right hand spans a B♭4–B♭5 black-key octave, driving viscous twilight fluid swirls, crackling edge arcs, and stardust plumes directly from each key strike.

## Features

- **Full 88-Key 3D Piano (A0–C8)**: Rendered with an overhead off-axis `PerspectiveCamera` so white keys stay pixel-aligned with falling notes while outer black keys naturally reveal their 3D side faces; matte-satin ebony & ivory PBR finish with individual key travel.
- **Procedural Two-Hand PBR Pianist**: 15.6k-vertex rigged hands with subsurface-warmed skin, micro-pore roughness/bump maps, baked crease AO, subtle fingernails, and real-time mesh-level key-contact solving.
- **Real-Time WebGL2 Visual FX**:
  - **Viscous Navier-Stokes Fluid Canvas**: `1024×512` dye grid with curl vorticity confinement, 20-step Jacobi pressure projection, pseudo-3D normal shading, 4-level mip-pyramid HDR bloom, and volumetric sunrays — accumulating slow, localized strokes into an abstract scroll across a piece.
  - **Electric-Arc Edge & Stardust Flares**: 3-filament fractal lightning waveform driven by a 1D horizontal spectrum wave, vertical key-hit light spires, and 3,200 curl-flow stardust micro-particles.
  - **GPU Ice-Crystal Note Bars**: Instanced Three.js shader bars with sRGB pastel gradients, soft self-emission, and intermittent internal ice-crystal glints.
- **17 Built-in MIDI Arrangements + Custom Upload**: Play with keyboard shortcuts (C2–C7), mouse, or touch; seek anywhere on the timeline, change speed (`0.5×`–`2×`), or upload your own `.mid` files. Audio uses Tone.js Salamander Grand Piano samples.

## Tech Stack

| Layer               | Technology                                                                         | Role                                                                            |
| ------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| UI & App            | Vue 3, TypeScript, Tailwind CSS, Vite                                              | Controls, timeline, MIDI upload, responsive layout                              |
| 3D Piano & Hands    | Three.js (`PerspectiveCamera`, `MeshPhysicalMaterial`, `RoomEnvironment`)          | 88-key 3D keyboard, PBR hands/nails, soft shadow mapping                        |
| Fluid & Particle FX | WebGL2 Custom GLSL Shaders (Ping-Pong `HalfFloat` FBOs, `InstancedBufferGeometry`) | Navier-Stokes fluid, mip-bloom, sunrays, electric arcs, stardust, crystal notes |
| Audio               | Tone.js (`Sampler`)                                                                | Salamander Grand Piano sample playback                                          |
| Deployment          | Netlify (CN GeoIP routing) + Aliyun OSS + GitHub Actions                           | Incremental MD5 CDN sync for large static assets                                |

## MIDI-to-Fingering Algorithm

Raw MIDI only specifies _(time, pitch, duration, velocity)_ — never which hand or finger played each note. The [planner](src/performance/plan.ts) turns arbitrary MIDI streams into playable two-hand trajectories via a 5-stage pipeline:

```mermaid
flowchart LR
  A["MIDI Events<br/>(t, pitch, dur, vel)"] --> B["Chord Grouping &<br/>Two-Hand Split"]
  B --> C["Deduplicated Beam Search<br/>(Pose + Pedagogy Cost)"]
  C --> D["Voicing Blend &<br/>Wrist Trajectory"]
  D --> E["Skinned Mesh Contact<br/>& Collision Solver"]
  E --> F["Three.js PBR Hands<br/>+ WebGL2 Fluid FX"]
```

### 1. Hand-Pose & Melodic Ergonomics Objective

For each simultaneous note group at time $t$, the solver evaluates candidate left/right splits and order-preserving finger assignments $\mathcal{D} \subseteq \{1,2,3,4,5\}$ across five hand-span widths $w \in \{0,\dots,4\}$. Each single-hand candidate minimizes:

$$
J_{\text{pose}}(h, p) = \sum_{f \in \mathcal{D}} \Big( 8\,\delta_f^2 + 24\max(0, \delta_f - 0.48)^2 + w_{\text{edge}}(f) \Big) + 0.22\,\Delta x + \left(\frac{\Delta x}{1.8 + 0.013\,\Delta t}\right)^2 + J_{\text{trans}}
$$

where $\delta_f$ is the horizontal finger-pad offset error (in white-key widths), $\Delta x = |x_t - x_{t-1}|$ is wrist travel over interval $\Delta t$ (ms), and $w_{\text{edge}}(f)$ discourages awkward isolated thumb/pinky black-key landings while still allowing wide-interval anchors.

The melodic transition term $J_{\text{trans}}$ encodes piano pedagogy over connected phrases ($\Delta t < 450\text{ ms}$, urgency $u = \text{clamp}(1 - \Delta t/450)$):

- Penalizes repeating the **same finger on different adjacent pitches** ($+3.2u$ stepwise, $+2.4u$ mid-span).
- Enforces **monotonic finger order** while permitting **thumb-under** ($f_t = 1$ ascending) and **cross-over-thumb** ($f_{t-1} = 1$ descending), heavily penalizing non-thumb crossings ($+2.8u$).

### 2. Multi-Step Deduplicated Beam Search

Rather than greedy 1-step assignment, the planner maintains a beam of width $B = 6$ across phrases (deduplicated by a packed 22-bit state signature of left/right finger masks and quantized wrist positions) minimizing cumulative two-hand cost:

$$
C(s_t) = C(s_{t-1}) + J_L + J_R + \lambda_{\text{sep}} \max\!\Big(0,\, c(w_L) + c(w_R) - (x_R - x_L)\Big) + c_{\text{split}}
$$

where $c(w) = 3.43 + 0.405\,w$ is the thumb-side hand clearance bound and $c_{\text{split}}$ keeps single-hand octaves intact unless a jump forces a split.

### 3. Mesh-Level Contact Verification

At runtime, [contact.ts](src/performance/contact.ts) mirrors GPU skinning on the deformed 15.6k-vertex hand mesh to refine finger flexion and lift the wrist if any triangle approaches a neighboring raised black key.

### Quantitative Benchmarks (17 Bundled Pieces)

Run the full regression suite locally with `node scripts/check-hands.mjs`:

| Metric across 17 bundled MIDI pieces (52,648 notes)                               | Result                                 |
| --------------------------------------------------------------------------------- | -------------------------------------- |
| Distinct key attacks assigned to fingers                                          | **52,572 / 52,572 (100%)**             |
| Sampled 3D mesh collision & hand-separation checks                                | **1,367 / 1,367 (100%)**               |
| Sampled black-key fingertip landings within width/depth/height tolerance          | **909 / 930 (97.7%)**                  |
| Fast melodic same-finger-different-key transitions ($\Delta t \le 400\text{ ms}$) | **1.3%** (down from 20.2%, **-93.6%**) |
| Average end-to-end fingering planning time per piece                              | **~236 ms**                            |

## Run Locally

Requires Node.js 24+.

```sh
git clone https://github.com/takosenpai2687/virtual-piano.git
cd virtual-piano
npm ci
npm run dev
```

- `npm run build`: Type-check (`vue-tsc`) and build into `dist/`.
- `node scripts/check-hands.mjs --report-misses`: Run the 17-piece fingering and 3D mesh contact suite.
- Add built-in songs by placing `.mid` files in [public/](public/).

## License & Credits

Code is licensed under [Apache 2.0](LICENSE). See [docs/hand-asset.md](docs/hand-asset.md) for hand-mesh credits (Pablo Mesquida / Blender Studio Human Base Meshes). Fluid simulation architecture is inspired by [PavelDoGreat/WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation).

---

<a id="chinese"></a>

# Virtual Piano（中文说明）

[Back to English](#english)

在浏览器中弹奏完整的 **88 键 3D 音乐会钢琴**，或加载任意 MIDI 文件，观看两只具备 PBR 皮肤与指法求解能力的 3D 双手在实时 WebGL2 流体、电弧与星尘舞台上自动演奏。

[在线体验](https://tako-piano.netlify.app/) · [观看双手演奏视频](screenshots/unravel-hands.mp4)

## 核心特性

- **完整 88 键 3D 钢琴（A0–C8）**：采用架设于中央 C 正上方的离轴透视相机（`PerspectiveCamera`），白键平面与 2D 瀑布流保持 100% 像素对齐，左右两端黑键自然呈现真实 3D 内侧立面；哑光缎面乌木与象牙 PBR 材质，独立键程下沉。
- **程序化 PBR 3D 双手**：15,655 顶点蒙皮手部模型，具备次表面散射暖阴影、512×512 皮肤微孔纹理、烘焙指缝 AO、分区域半月牙 PBR 指甲，以及实时变形网格级触键防穿模求解。
- **实时 WebGL2 视觉特效**：
  - **高粘稠 Navier-Stokes 流体画卷**：`1024×512` 液态染料网格 + 涡度约束 + 20 步 Jacobi 压力投影 + 伪 3D 法线光照 + 4 级 Mip 金字塔泛光 + 体积光，由每次触键驱动暮夜靛蓝、紫罗兰、玫瑰洋红与香槟金慢速交织，整曲绘成一幅抽象油画长卷（切歌/停止自动清屏）。
  - **交界高压电弧与星尘光针**：3 层分形高压电弧随 1D 横向频谱行波震荡，搭配击键垂直光针与 3,200 颗卷曲流场超细星尘。
  - **GPU 冰晶闪烁音符条**：Three.js 实例化着色器渲染原汁原味的柔彩渐变，内置双层时隐时现的冰晶星芒闪烁。
- **17 首内置改编谱 + 自定义上传**：支持键盘快捷键（C2–C7）、鼠标与触控演奏，支持进度条任意跳转、`0.5×`–`2×` 变速与本地 MIDI 上传；音源基于 Tone.js Salamander Grand Piano 采样。

## 技术栈

| 模块           | 技术选型                                                                   | 职责                                                        |
| -------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 应用框架       | Vue 3, TypeScript, Tailwind CSS, Vite                                      | 播放控制、进度条、MIDI 上传与响应式界面                     |
| 3D 钢琴与双手  | Three.js（`PerspectiveCamera`、`MeshPhysicalMaterial`、`RoomEnvironment`） | 88 键 3D 琴盘、PBR 双手与指甲、软阴影渲染                   |
| 流体与粒子特效 | WebGL2 自定义 GLSL 着色器（半浮点双缓冲 FBO、`InstancedBufferGeometry`）   | 纳维-斯托克斯流体、多级泛光、体积光、电弧、星尘、冰晶音符条 |
| 音频引擎       | Tone.js（`Sampler`）                                                       | Salamander 三角钢琴采样实时发声                             |
| 部署与加速     | Netlify（中国大陆 GeoIP 分流）+ 阿里云 OSS + GitHub Actions                | 大静态资源 MD5 增量自动同步 CDN                             |

## MIDI 自动指法求解算法

普通 MIDI 只包含 _(时间、音高、时值、力度)_，不包含左右手与指号。[plan.ts](src/performance/plan.ts) 通过五阶段管线从任意 MIDI 自动规划出符合钢琴演奏法的双手动作：

```mermaid
flowchart LR
  A["MIDI 事件流<br/>(时间/音高/时值/力度)"] --> B["同拍和弦分组与<br/>左右手拆分"]
  B --> C["去重束搜索<br/>(手型代价 + 演奏法转移)"]
  C --> D["精校和弦手型混合与<br/>手腕轨迹采样"]
  D --> E["蒙皮网格实时触键与<br/>防穿模校正"]
  E --> F["Three.js PBR 双手<br/>+ WebGL2 流体特效"]
```

### 1. 手型适配与演奏法代价函数

在每个击键时刻 $t$，算法遍历所有合法左右手拆分与保序指号映射 $\mathcal{D} \subseteq \{1,2,3,4,5\}$ 及 5 档手张开宽度 $w \in \{0,\dots,4\}$，单手候选姿态的代价为：

$$
J_{\text{pose}}(h, p) = \sum_{f \in \mathcal{D}} \Big( 8\,\delta_f^2 + 24\max(0, \delta_f - 0.48)^2 + w_{\text{edge}}(f) \Big) + 0.22\,\Delta x + \left(\frac{\Delta x}{1.8 + 0.013\,\Delta t}\right)^2 + J_{\text{trans}}
$$

其中 $\delta_f$ 为指腹横向偏差（单位：白键宽），$\Delta x = |x_t - x_{t-1}|$ 为间隔 $\Delta t$（ms）内的手腕位移，$w_{\text{edge}}(f)$ 约束孤立黑键落指，同时允许大跨度分解音程以 1 指锚定。

连贯乐句（$\Delta t < 450\text{ ms}$，紧迫度 $u = \text{clamp}(1 - \Delta t/450)$）中的旋律转移代价 $J_{\text{trans}}$ 遵循专业钢琴演奏法：

- 严厉惩罚**不同相邻音高连续复用同一手指**（级进 $+3.2u$，中跨度 $+2.4u$）。
- 鼓励**顺指单调指序**，允许上行**拇指穿指**与下行**跨过拇指**，严厉惩罚非拇指交叉（$+2.8u$）。

### 2. 跨乐句去重束搜索与网格级触键验证

求解器在整个乐句内维持宽度 $B = 6$ 的多步束搜索（以 22-bit 整数签名对左右手激活指型与量化腕位去重），联合优化双手总代价并保证双手安全间距 $c(w) = 3.43 + 0.405\,w$：

$$
C(s_t) = C(s_{t-1}) + J_L + J_R + \lambda_{\text{sep}} \max\!\Big(0,\, c(w_L) + c(w_R) - (x_R - x_L)\Big) + c_{\text{split}}
$$

运行时由 [contact.ts](src/performance/contact.ts) 在 CPU 端镜像 GPU 蒙皮变形，逐三角面检测指腹与相邻黑键的间隙，微调指节弯曲度并在必要时抬腕避免任何穿模。

### 量化评测数据（17 首内置曲目全量回归）

本地运行 `node scripts/check-hands.mjs` 可复现以下全部指标：

| 评测维度（17 首内置曲目，共 52,648 个音符）            | 实测结果                                 |
| ------------------------------------------------------ | ---------------------------------------- |
| 不同键位击键指号分配覆盖率                             | **52,572 / 52,572（100%）**              |
| 3D 变形网格双手间距与无穿模校验                        | **1,367 / 1,367（100%）**                |
| 抽样黑键指腹三维触键容差命中率                         | **909 / 930（97.7%）**                   |
| 快速旋律“异音同指”比例（$\Delta t \le 400\text{ ms}$） | **1.3%**（优化前 20.2%，**下降 93.6%**） |
| 单曲平均全量指法规划耗时                               | **~236 ms**                              |

## 本地运行

需要 Node.js 24+：

```sh
git clone https://github.com/takosenpai2687/virtual-piano.git
cd virtual-piano
npm ci
npm run dev
```

- `npm run build`：执行 `vue-tsc` 类型检查并构建生产包至 `dist/`。
- `node scripts/check-hands.mjs --report-misses`：运行 17 首曲目的指法与 3D 网格碰撞回归测试。
- 将 `.mid` 文件放入 [public/](public/) 并重启即可新增内置曲目。

## 开源协议与致谢

项目代码采用 [Apache 2.0](LICENSE) 协议；手部模型署名与授权说明见 [docs/hand-asset.md](docs/hand-asset.md)；流体仿真管线灵感源自 [PavelDoGreat/WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation)。
