<a id="english"></a>

# Virtual Piano

<p align="center"><a href="#english">English</a> · <a href="#chinese">中文</a></p>

Play an **88-key piano** in your browser, or open a MIDI file and watch two 3D hands work out the fingering. Follow the falling notes, slow a passage down, or pause to inspect a chord.

<h3 align="center"><a href="https://tako-piano.netlify.app/">Play online</a></h3>

![A cascading diagonal run of colored notes above both 3D hands and purple swirls of light above the keys in This Game.](screenshots/this-game-run.jpg)

_This Game · Animenz · 0:47.950 — Both hands voice chords beneath a cascading diagonal run of notes with glittering trails and fluid swirls above the keys._

## What you can see and hear

- **Hands and keys.** Each [Blender hand](docs/hand-asset.md) has 28 bones, 14 pose-driven shapes and 61,907 rendered vertices. Watch the palm open for an octave and the middle fingers curl over the keys. Skin folds respond to finger flexion. In 3D playback, a key loses its highlight when the finger lifts, even if the note sustains.
- **Motion and light.** Falling notes leave trails that freeze on pause. The notes reveal a stationary glitter pattern as they pass. Each strike sends a plume through the fluid, stirs the star field and casts a faint tint on nearby keys and fingertips.
- **Rendering.** A single Three.js WebGL2 renderer draws the notes, fluid, hands and keyboard. The piano and hands share an HDR render target with ACES tone mapping. A Canvas 2D fallback keeps the piano playable without WebGL2.
- **Playback.** Choose one of 17 arrangements or upload a MIDI file. Seek, change speed from 0.5× to 2×, or play with the computer keyboard, mouse or touch. The piano loads all 16 Accurate-Salamander 6.3 velocity layers on demand. MIDI CC64 controls sustain and simulated string resonance. Hold the backquote key (left of 1 on US keyboards) to pedal manually.

## MIDI fingering planning

MIDI gives the pitch and timing of each note. The [planner](src/performance/plan.ts) infers one possible fingering, then a background worker tests difficult passages on the 3D keyboard.

```mermaid
flowchart LR
  A[MIDI onsets] --> B[Two-hand beam search] --> C[Initial fingering]
  C --> D[3D contact check]
  D -->|Try a correction| E[Adjust pose or fingering]
  E -->|Recheck nearby notes| D
  D -->|Accept| F[Updated fingering]
```

### 1. Candidate hand poses and fingertip placement error

For each group of simultaneous notes, the planner tries different splits between the hands. Either hand can cross middle C. For each split, it tests finger combinations in pitch order and up to five hand spans.

The horizontal error $\delta$ is the distance from a predicted finger pad to its key center, in white-key widths. Each finger contributes this penalty to a candidate pose.

```math
E(\delta) = 8\delta^2 + 24\max(0, \delta - 0.48)^2
```

For offsets above 0.48 white-key widths, the second term adds a quadratic penalty proportional to the square of the excess distance.

### 2. Adaptive beam search and cumulative path cost

At each onset, the planner extends the candidate fingering paths and retains those with the lowest cumulative cost.

```math
C_t = C_{t-1} + J_L + J_R + \lambda \max(0, d_{\mathrm{safe}} - d) + S
```

- $J_L$ and $J_R$ account for reach, wrist travel, held notes and [thumb crossings](src/performance/phrases.ts). Fast repeated notes favor alternating adjacent fingers. A rest makes changing position easier.
- When hand separation $d$ falls below the clearance required by the two spans, the shortfall is weighted by $\lambda$. It decreases smoothly from 4 for simultaneous attacks to 1.25 when the hands play at least 80 ms apart.
- $S$ is zero for one hand, 1.46 for a split and 4.6 for splitting a two-note octave.

The search keeps up to **6 paths** normally and **32** for difficult passages such as fast runs or wide chords. A gap of more than 650 ms before the next onset reduces the beam to one path.

### 3. 3D contact verification and fingering refinement

The [worker](src/performance/feedback.ts) checks each deformed finger pad against the tilted key surface at its playing depth. It can adjust wrist position and finger curl, swap fingers or redistribute notes. It rechecks nearby attacks before applying a correction.

In the [earlier benchmark](docs/fingering-results.zh.md) at **3:17.727 in Unravel**, changing the right hand from **2–4–5** to **1–2–4** on D5, F5 and B♭5 reduced the gap above D5 from **0.693 to 0.012** white-key widths.

If more than ten distinct pitches start together, the animation keeps the outer notes and the eight strongest inner notes. Audio still follows the full MIDI file.

## Run Locally

Built with Vue 3, TypeScript, Three.js and Vite. Requires Node.js 24+.

```sh
git clone https://github.com/takosenpai2687/virtual-piano.git
cd virtual-piano
npm ci
npm run dev
```

- `npm run build`: Type-check (`vue-tsc`) and build into `dist/`.
- `node scripts/check-hands.mjs --report-misses`: Run the 17-piece fingering and 3D mesh contact suite.
- Add built-in songs by placing `.mid` files in [public/](public/).
- Run `node scripts/check-anatomy.mjs` to verify the subdivided hand surface.

## License & Credits

Code is licensed under [Apache 2.0](LICENSE). See [docs/hand-asset.md](docs/hand-asset.md) for hand-mesh credits (Pablo Mesquida / Blender Studio Human Base Meshes). Fluid simulation architecture is inspired by [PavelDoGreat/WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation).

[Piano samples and mapping](public/piano-credits.txt) by Alexander Holm, Chisato Yamauchi and Hiroharu Narikawa are adapted under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). To rebuild the included samples, install FFmpeg with libmp3lame and run `python scripts/build-piano.py <path-to-zip>` with the [6.3 FLAC archive](https://archive.org/details/httpswww.ir.isas.jaxa.jpcyamauchaccuratesalamander).

---

<a id="chinese"></a>

# Virtual Piano（中文说明）

<p align="center"><a href="#english">Back to English</a></p>

在浏览器里弹奏 **88 键钢琴**，或打开 MIDI 文件，看三维双手如何分配指法。可以跟着下落的音符练习，放慢难句，也可以随时暂停，观察一个和弦的手型。

<h3 align="center"><a href="https://tako-piano.netlify.app/">Play online</a></h3>

![双手分跨高低音区，右手上方的音符沿斜线落入粉色涡流。](screenshots/gurenge-descending-run.jpg)

_《紅蓮華》· 3:24.659　右手同时按下 D5、F♯5 和 D6，随后从 D7 快速下行三个八度至 D4。_

## 演奏细节

- **手型与触键** 每只 [Blender 手模](docs/hand-asset.md) 有 28 根骨骼、14 个形态键和 61,907 个渲染顶点。弹八度时，掌弓展开，指节细纹随手指弯曲而变化。三维自动演奏时，高亮跟随指腹触键，手指离开后声音仍可延续。
- **音符与流体** 音符下落时映出固定位置的细碎闪光，尾迹随暂停定格。触键激起的流体带动背景星尘，光柱的颜色也会映在附近的琴键和指尖上。
- **渲染管线** 音符、流体、双手和键盘共用一个 Three.js WebGL2 渲染器。双手与琴键在同一 HDR 缓冲区中渲染，经 ACES 色调映射后合成。缺少 WebGL2 支持时，仍可使用 Canvas 2D 键盘演奏。
- **播放与练习** 内置 17 首改编曲，支持上传 MIDI、拖动进度和 0.5× 至 2× 变速。可用电脑键盘、鼠标或触屏演奏，按需加载 Accurate-Salamander 6.3 的全部 16 档力度采样。MIDI CC64 控制延音和模拟琴弦共鸣。手动演奏时按住反引号键（美式键盘数字 1 左侧）踩下踏板，松开即抬起。

## MIDI 指法规划

[规划器](src/performance/plan.ts) 根据 MIDI 音符的音高、起音时间和时值生成初始指法。后台线程利用三维手模和键盘模型验证复杂段落的触键位置。

```mermaid
flowchart LR
  A[MIDI 起音分组] --> B[双手束搜索] --> C[初始指法]
  C --> D[三维触键检查]
  D -->|尝试修正| E[调整手位或指法]
  E -->|连同相邻音复查| D
  D -->|采纳| F[更新指法]
```

### 1. 候选手型生成与指腹落点误差

规划器按起音时间对音符分组，并为每组枚举左右手的分配方案。双手的分界随乐句变化，任一只手均可跨越中央 C。对于每种方案，规划器按音高顺序枚举指法，并评估最多五种手掌张开幅度。

用白键宽度作单位，记预测指腹到目标键中心的横向距离为 $\delta$。每根手指的落点代价为

```math
E(\delta) = 8\delta^2 + 24\max(0, \delta - 0.48)^2
```

当横向偏差超过 0.48 个白键宽度时，第二项对超出阈值的部分施加额外的二次惩罚。

### 2. 自适应束搜索与路径累计代价

规划器在每组起音处扩展候选指法路径，按累计代价从低到高排序，保留代价最低的若干条路径。

```math
C_t = C_{t-1} + J_L + J_R + \lambda \max(0, d_{\mathrm{safe}} - d) + S
```

- $J_L$ 和 $J_R$ 是左右手各自的代价，考虑落点、移腕、保留音和[穿指](src/performance/phrases.ts)。快速同音连奏倾向于相邻手指轮换，休止后允许更自由地换位。
- 当双手间距 $d$ 小于当前手型所需的安全距离时，按差额加罚。双手同时换位时权重 $\lambda$ 为 4，随后随两手起音时间差平滑下降，间隔达到 80 毫秒时为 1.25。
- $S$ 表示双手分奏的代价。单手弹奏时为 0，双手分奏时通常为 1.46。若仅有两个音且构成八度，分奏代价提高至 4.6。

普通段落最多保留 **6 条路径**，快速跑动、宽和弦等难段最多保留 **32 条**。若距离下一组起音超过 650 毫秒，仅保留累计代价最低的路径。

### 3. 三维触键验证与指法修正

[后台线程](src/performance/feedback.ts) 测量变形后的指腹与运动键面之间的间隙，尝试调整手腕位置、指节弯曲程度、指号或双手分工。采纳修正前，还会复查相邻起音。

在[此前的指法测试](docs/fingering-results.zh.md)中，《Unravel》**3:17.727** 处，右手弹 D5、F5、B♭5 的指法从 **2、4、5 指**改为 **1、2、4 指**，D5 上方的指腹间隙从 **0.693 降至 0.012** 个白键宽。

若同一时刻有超过十个不同音高起音，动画保留最高音、最低音和力度最大的八个内声部音，音频仍按完整 MIDI 播放。

## 本地运行

项目使用 Vue 3、TypeScript、Three.js 和 Vite，需要 Node.js 24+。

```sh
git clone https://github.com/takosenpai2687/virtual-piano.git
cd virtual-piano
npm ci
npm run dev
```

- `npm run build`：执行 `vue-tsc` 类型检查并构建生产包至 `dist/`。
- `node scripts/check-hands.mjs --report-misses`：运行 17 首曲目的指法与 3D 网格碰撞回归测试。
- 将 `.mid` 文件放入 [public/](public/) 并重启即可新增内置曲目。
- 运行 `node scripts/check-anatomy.mjs` 检查细分后的手部网格。

## 开源协议与致谢

项目代码采用 [Apache 2.0](LICENSE) 协议；手部模型署名与授权说明见 [docs/hand-asset.md](docs/hand-asset.md)；流体仿真管线灵感源自 [PavelDoGreat/WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation)。

[钢琴采样与键位映射](public/piano-credits.txt)改编自 Alexander Holm、Chisato Yamauchi 和 Hiroharu Narikawa 的作品，采用 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 许可。仓库已包含采样。如需重新生成，安装支持 libmp3lame 的 FFmpeg，下载 [6.3 版 FLAC 压缩包](https://archive.org/details/httpswww.ir.isas.jaxa.jpcyamauchaccuratesalamander)，执行 `python scripts/build-piano.py <压缩包路径>`。
