<a id="english"></a>

# Virtual Piano

<p align="center"><a href="#english">English</a> · <a href="#chinese">中文</a></p>

Play a full **88-key 3D concert piano** in your browser or load any MIDI file to watch two procedurally animated PBR hands perform it over a real-time WebGL2 fluid, electric-arc, and stardust stage.

[Play Online](https://tako-piano.netlify.app/)

![Gurenge on the 88-key 3D piano with two-hand chords, viscous twilight fluid swirls, crackling electric-arc keyboard edge, and ice-crystal glittering note bars.](screenshots/gurenge-chord.jpg)

**Gurenge (紅蓮華) · 3:00** — Full 88-key PBR concert piano with procedural two-hand chord voicing, driving viscous twilight fluid swirls, crackling edge arcs, and ice-crystal note bars directly from each key strike.

## Features

- **Full 88-Key 3D Piano (A0–C8)**: Rendered with an overhead off-axis `PerspectiveCamera` so white keys stay pixel-aligned with falling notes while outer black keys naturally reveal their 3D side faces; matte-satin ebony & ivory PBR finish with individual key travel.
- **Procedural Two-Hand PBR Pianist**: Each [Blender hand](docs/hand-asset.md) uses 28 bones and 14 pose-driven shapes. Tendons rise, knuckles flex and fine skin folds stretch with the performance. The key-contact solver tracks the deformed mesh.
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

The [planner](src/performance/plan.ts) infers one possible fingering from MIDI note events. A background worker tests difficult chords against the same 3D hand model used for playback.

```mermaid
flowchart LR
  A["MIDI Events<br/>(t, pitch, dur, vel)"] --> B["Chord Grouping &<br/>Two-Hand Split"]
  B --> C["Deduplicated Beam Search<br/>(Pose + Pedagogy Cost)"]
  C --> D["Voicing Blend &<br/>Wrist Trajectory"]
  D --> E["Skinned Mesh Contact<br/>& Collision Solver"]
  E -->|Revise fingering or split| C
  E --> F["Three.js PBR Hands<br/>+ WebGL2 Fluid FX"]
```

### 1. Hand-Pose & Melodic Ergonomics Objective

For each simultaneous note group at time $t$, the solver evaluates candidate left/right splits and order-preserving finger assignments $\mathcal{D} \subseteq \lbrace 1, 2, 3, 4, 5 \rbrace$ across five hand-span widths $w \in \lbrace 0, \dots, 4 \rbrace$. The main terms in the single-hand cost are

$$
J_{\text{pose}}(h, p) = \sum_{f \in \mathcal{D}} \Big( 8 \delta_f^2 + 24 \max(0, \delta_f - 0.48)^2 + w_{\text{edge}}(f) \Big) + 0.22 \Delta x + \left(\frac{\Delta x}{1.8 + 0.013 \Delta t}\right)^2 + J_{\text{trans}}
$$

where $\delta_f$ is the horizontal finger-pad offset error (in white-key widths), $\Delta x = |x_t - x_{t-1}|$ is wrist travel over interval $\Delta t$ (ms), and $w_{\text{edge}}(f)$ discourages awkward isolated thumb/pinky black-key landings while still allowing wide-interval anchors.

[Phrase analysis](src/performance/phrases.ts) follows ascending and descending lines through scales and arpeggios. It scores thumb pivots, finger spacing and the end of each run. Each finger tracks its own note release. A held note can continue through the next attack when the new position still permits it.

### 2. Adaptive search

The planner keeps up to six paths in ordinary passages and up to 32 for runs, dense chords, wide intervals and fast changes. It scores both hands together and traces the selected path back through the phrase.

$$
C(s_t) = C(s_{t-1}) + J_L + J_R + \lambda_{\text{sep}} \max\Big(0, c(w_L) + c(w_R) - (x_R - x_L)\Big) + c_{\text{split}}
$$

where $c(w) = 3.43 + 0.405 w$ is the thumb-side hand clearance bound and $c_{\text{split}}$ keeps single-hand octaves intact unless a jump forces a split.

### 3. Mesh-Level Contact Verification

[Contact feedback](src/performance/feedback.ts) measures the deformed finger pads against moving keys. The worker tries changes to wrist height, depth, finger curvature, finger assignment and the split between hands. It checks adjacent attacks before accepting a change. Playback can start with the first plan. Adjustments near the playhead wait until the gesture passes or playback pauses.

### Benchmarks

Run `node scripts/check-hands.mjs` for the regression tests and `node docs/audit-fingerings.mjs` for every onset in all 17 pieces. [Before and after measurements](docs/fingering-results.zh.md) include the remaining misses and test limitations.

| 17 pieces, after background refinement                          |          Before |           After |
| --------------------------------------------------------------- | --------------: | --------------: |
| Distinct key attacks assigned                                   | 52,572 / 52,572 | 52,572 / 52,572 |
| Black-key contacts within 3D tolerance                          | 20,530 / 20,875 | 20,786 / 20,875 |
| White-key contacts within 3D tolerance                          | 10,924 / 31,695 | 26,372 / 31,695 |
| Same finger on consecutive different single notes within 400 ms |    249 / 18,283 |    105 / 18,656 |
| Onsets with no detected mesh overlap                            | 31,191 / 31,191 | 31,191 / 31,191 |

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

<p align="center"><a href="#english">Back to English</a></p>

在浏览器中弹奏完整的 **88 键 3D 音乐会钢琴**，或加载任意 MIDI 文件，观看两只具备 PBR 皮肤与指法求解能力的 3D 双手在实时 WebGL2 流体、电弧与星尘舞台上自动演奏。

[在线体验](https://tako-piano.netlify.app/)

## 核心特性

- **完整 88 键 3D 钢琴（A0–C8）**：采用架设于中央 C 正上方的离轴透视相机（`PerspectiveCamera`），白键平面与 2D 瀑布流保持 100% 像素对齐，左右两端黑键自然呈现真实 3D 内侧立面；哑光缎面乌木与象牙 PBR 材质，独立键程下沉。
- **程序化 PBR 3D 双手**：每只 [Blender 手模](docs/hand-asset.md) 有 28 根骨骼和 14 个形态键。掌弓、手背肌腱和指关节随演奏动作起伏，皮肤有细纹、浅静脉和微孔，触键检测使用变形后的网格。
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

[指法规划器](src/performance/plan.ts) 从 MIDI 音符推算一种可能的双手指法。后台线程用播放时的三维手部模型试弹难点，再将结果反馈给规划器。

```mermaid
flowchart LR
  A["MIDI 事件流<br/>(时间/音高/时值/力度)"] --> B["同拍和弦分组与<br/>左右手拆分"]
  B --> C["去重束搜索<br/>(手型代价 + 演奏法转移)"]
  C --> D["精校和弦手型混合与<br/>手腕轨迹采样"]
  D --> E["蒙皮网格实时触键与<br/>防穿模校正"]
  E -->|调整指法或重新分手| C
  E --> F["Three.js PBR 双手<br/>+ WebGL2 流体特效"]
```

### 1. 手型适配与演奏法代价函数

在每个击键时刻 $t$，算法遍历所有合法左右手拆分与保序指号映射 $\mathcal{D} \subseteq \lbrace 1, 2, 3, 4, 5 \rbrace$ 及 5 档手张开宽度 $w \in \lbrace 0, \dots, 4 \rbrace$，下面列出单手代价的主要项。

$$
J_{\text{pose}}(h, p) = \sum_{f \in \mathcal{D}} \Big( 8 \delta_f^2 + 24 \max(0, \delta_f - 0.48)^2 + w_{\text{edge}}(f) \Big) + 0.22 \Delta x + \left(\frac{\Delta x}{1.8 + 0.013 \Delta t}\right)^2 + J_{\text{trans}}
$$

其中 $\delta_f$ 为指腹横向偏差（单位：白键宽）， $\Delta x = |x_t - x_{t-1}|$ 为间隔 $\Delta t$ （ms）内的手腕位移， $w_{\text{edge}}(f)$ 约束孤立黑键落指，同时允许大跨度分解音程以 1 指锚定。

[乐句分析](src/performance/phrases.ts) 沿着音阶、琶音的上行和下行方向评估穿指、指距和收尾位置。每个手指分别记录放键时间。新手位仍可够到延续音时，其他手指按键不会打断它。

### 2. 自适应搜索与触键反馈

普通段落最多保留 6 条路径，连续跑动、密集和弦、宽音程或快速换位时最多保留 32 条。算法联合评估双手代价，沿着胜出的路径回溯整段指法。

$$
C(s_t) = C(s_{t-1}) + J_L + J_R + \lambda_{\text{sep}} \max\Big(0, c(w_L) + c(w_R) - (x_R - x_L)\Big) + c_{\text{split}}
$$

[触键反馈](src/performance/feedback.ts) 用变形后的指腹和运动中的键面测量实际间隙。后台线程尝试调整腕高、前后位置、指节弯曲、指号和左右手分工，复查相邻起音后再采纳修改。初始方案可直接播放，播放位置附近的修正会等动作结束或暂停后再应用。

### 测试结果

运行 `node scripts/check-hands.mjs` 做回归测试，运行 `node docs/audit-fingerings.mjs` 检查 17 首曲目的所有起音。[优化前后对照](docs/fingering-results.zh.md) 包含剩余偏差和测试范围。

| 17 首曲目，后台修正完成后  |          优化前 |          优化后 |
| -------------------------- | --------------: | --------------: |
| 不同起音键位已分配手指     | 52,572 / 52,572 | 52,572 / 52,572 |
| 黑键指腹通过三维触键检查   | 20,530 / 20,875 | 20,786 / 20,875 |
| 白键指腹通过三维触键检查   | 10,924 / 31,695 | 26,372 / 31,695 |
| 400 ms 内连续单音异键同指  |    249 / 18,283 |    105 / 18,656 |
| 未检测到网格相交的起音时刻 | 31,191 / 31,191 | 31,191 / 31,191 |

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
