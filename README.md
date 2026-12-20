<a id="english"></a>

# Virtual Piano

<p align="center"><a href="#english">English</a> · <a href="#chinese">中文</a></p>

Play an **88-key piano** in your browser. Upload a MIDI file to watch two 3D hands play it, then slow down a fast run or pause on a chord to see which fingers land on which keys.

<h3 align="center"><a href="https://tako-piano.netlify.app/">Play online</a></h3>

![A diagonal run of notes falls between blue and violet nebulae as both hands play This Game.](screenshots/this-game-run.jpg)

_This Game · Animenz · 0:47.950 — Both hands play chords as wisps of violet smoke rise from the keys._

## What you can see and hear

- **Hands and keys.** Switch between two [hand models](docs/hand-asset.md) to see how the fingers stretch across an octave. A key lights up when a finger presses it and dims when the finger lifts, even if the sustain pedal keeps the note ringing.
- **Practice controls.** Pick one of 17 arrangements or upload a MIDI file. Drag the playhead to revisit a passage and adjust the speed from 0.5× to 2×. Play with your keyboard, mouse or touchscreen. On desktop, click the eye icon to show or hide keyboard shortcuts on the keys.
- **Sound.** The piano draws on 16 velocity layers, loading samples as needed. MIDI pedal data (CC64) controls sustain and simulated string resonance. To sustain notes as you play, hold the backquote key (to the left of 1 on a US keyboard).
- **Visuals.** Wisps of smoke rise from the keys as you play. Stars drift past each other, and the nebulae gradually change color as the music moves from one register to another. Browsers without WebGL2 use a 2D keyboard.

## MIDI fingering planning

A MIDI file tells us which notes to play, when they start and how long they last. The [planner](src/performance/plan.ts) uses that information to suggest a fingering for both hands. A background worker then checks whether the fingertips reach the keys in difficult passages.

```mermaid
flowchart LR
  A[MIDI onsets] --> B[Two-hand beam search] --> C[Initial fingering]
  C --> D[3D contact check]
  D -->|Try a correction| E[Adjust pose or fingering]
  E -->|Recheck nearby notes| D
  D -->|Accept| F[Updated fingering]
```

### 1. Candidate hand poses and fingertip placement error

For notes that start together, the planner tries several ways to divide them between the hands. Either hand can cross middle C. For each split, it tries finger combinations in pitch order and evaluates up to five hand spans.

For each finger, the planner measures the horizontal distance $\delta$ from the predicted fingertip position to the center of the target key. With $\delta$ measured in white-key widths, the cost for each finger is

```math
E(\delta) = 8\delta^2 + 24\max(0, \delta - 0.48)^2
```

Once the fingertip is more than 0.48 white-key widths off center, the second term adds a penalty that grows with the square of the excess distance.

### 2. Adaptive beam search and cumulative path cost

Each time a new group of notes begins, the planner extends the fingerings it has kept so far. It compares the total cost of each resulting path and keeps the least costly ones.

```math
C_t = C_{t-1} + J_L + J_R + \lambda \max(0, d_{\mathrm{safe}} - d) + S
```

- $J_L$ and $J_R$ account for reach, wrist travel, held notes and [thumb crossings](src/performance/phrases.ts). Fast repeated notes favor alternating adjacent fingers. Rests give the hands more time to change position.
- If the hands are closer together than their spans allow, the planner multiplies the shortfall $d_{\mathrm{safe}}-d$ by $\lambda$. This weight drops smoothly from 4 when the hands play together to 1.25 when they play at least 80 ms apart.
- $S$ is zero for one hand, 1.46 for a split and 4.6 for splitting a two-note octave.

The planner normally keeps up to **6 paths**. For fast runs or widely spaced chords, it considers up to **32**. If the next group starts more than 650 ms later, only the lowest-cost path carries over.

### 3. 3D contact verification and fingering refinement

The [worker](src/performance/feedback.ts) measures the gap between each finger pad and the key as it tilts downward. It can move the wrist, adjust how far a finger curls, choose another finger or pass a note to the other hand. Before accepting a change, it checks the surrounding notes again.

In an [earlier benchmark](docs/fingering-results.zh.md), the right hand played D5, F5 and B♭5 at **3:17.727 in Unravel**. Switching from **2–4–5** to **1–2–4** reduced the gap between the fingertip and D5 from **0.693 to 0.012** white-key widths.

If more than ten distinct pitches start together, the hands play the highest and lowest notes plus the eight inner notes with the highest velocities. You still hear every note in the MIDI file.

## Run Locally

To run the piano locally, install Node.js 24 or later.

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

Code is licensed under [Apache 2.0](LICENSE). See the [hand model credits](docs/hand-asset.md), [visual effects credits](docs/visual-credits.md) and [sample credits and rebuild instructions](docs/piano-samples.md). The adapted samples and mapping are licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

---

<a id="chinese"></a>

# Virtual Piano（中文说明）

<p align="center"><a href="#english">Back to English</a></p>

你可以在浏览器里弹奏 **88 键钢琴**，也可以上传 MIDI 文件，观看双手指法的 3D 演示。把快速乐句放慢，看看双手如何穿指、换位，或在按下和弦的瞬间暂停，仔细观察每根手指的落点。

<h3 align="center"><a href="https://tako-piano.netlify.app/">Play online</a></h3>

![左手在低音区、右手在高音区按下琴键。彩色音符沿斜线落下，粉紫色烟雾从键面升起。](screenshots/gurenge-descending-run.jpg)

_《紅蓮華》· 3:24.659　右手同时按下 D5、F♯5 和 D6，随后从 D7 快速下行三个八度至 D4。_

## 演奏细节

- **手型与触键**　切换两款[手模](docs/hand-asset.md)，观察弹八度时手指如何张开。按下琴键时，键面亮起，抬指后随即变暗。即使踩着延音踏板，也能看清手指何时离键。
- **播放与练习**　从 17 首内置曲目中选一首，或上传自己的 MIDI 文件。拖动进度条可以回听某一段，播放速度可在 0.5× 到 2× 之间调节。你也可以用电脑键盘、鼠标或触屏弹奏。在电脑上，点击眼睛图标即可显示或隐藏琴键上的快捷键。
- **钢琴音色**　钢琴提供 16 档力度采样，演奏时按需加载。播放 MIDI 时，踏板信号（CC64）控制延音和模拟琴弦共鸣。自己弹奏时，按住反引号键（美式键盘数字 1 左侧）即可延音，松开就相当于抬起踏板。
- **演奏画面**　每次触键，键面上都会升起一缕烟雾。远近的星点交错移动，星云的颜色随演奏音区缓慢变化。浏览器不支持 WebGL2 时，仍可使用二维键盘弹奏。

## MIDI 指法规划

MIDI 文件记录了每个音的音高、起音时间和时值。[指法规划器](src/performance/plan.ts) 据此为双手安排一套初始指法。遇到复杂段落，后台线程还会在三维键盘上检查每根手指能否按到目标琴键。

```mermaid
flowchart LR
  A[MIDI 起音分组] --> B[双手束搜索] --> C[初始指法]
  C --> D[三维触键检查]
  D -->|尝试修正| E[调整手位或指法]
  E -->|连同相邻音复查| D
  D -->|采纳| F[更新指法]
```

### 1. 候选手型生成与指腹落点误差

对于同时响起的一组音，规划器会尝试多种左右手分工。分工随乐句变化，两只手都可以跨过中央 C。每种分工下，规划器按音高顺序尝试不同的手指组合，并评估最多五种手掌跨度。

规划器以白键宽度为单位，计算指腹预计落点与目标琴键中心的横向距离 $\delta$。每根手指的落点代价为

```math
E(\delta) = 8\delta^2 + 24\max(0, \delta - 0.48)^2
```

当指腹偏离键中心超过 0.48 个白键宽度时，公式第二项会对超出的部分按平方加罚。

### 2. 自适应束搜索与路径累计代价

每遇到一组新音符，规划器都会沿着已有的候选指法继续往下推演，再比较各条路径的累计代价，保留代价最低的几条。

```math
C_t = C_{t-1} + J_L + J_R + \lambda \max(0, d_{\mathrm{safe}} - d) + S
```

- $J_L$ 和 $J_R$ 分别衡量左右手的演奏难度，考虑手指跨度、手腕移动、需要按住的音和[穿指](src/performance/phrases.ts)。快速重复同一个音时，规划器倾向于让相邻手指轮流弹奏。遇到休止，双手就有更多时间换位。
- 如果双手间距 $d$ 小于当前手型所需的安全距离，规划器会将差值乘以权重 $\lambda$，计入总代价。双手同时起音时，权重为 4。两手起音相隔越久，权重越低，间隔达到 80 毫秒时降至 1.25。
- $S$ 表示双手分奏的代价。单手弹奏时为 0，双手分奏时通常为 1.46。若仅有两个音且构成八度，分奏代价提高至 4.6。

一般情况下，规划器最多保留 **6 条路径**。遇到快速跑动或跨度较大的和弦时，最多保留 **32 条**。如果相邻两组音符的起音间隔超过 650 毫秒，规划器只沿代价最低的路径继续搜索。

### 3. 三维触键验证与指法修正

[后台线程](src/performance/feedback.ts) 会在琴键按下时，测量指腹与倾斜键面之间的间隙。如果手指没能准确触键，规划器会尝试移动手腕、调整手指弯曲程度、换指，或把某个音交给另一只手。采纳调整前，还会复查前后几个音的触键情况。

以[此前的指法测试](docs/fingering-results.zh.md)为例，《Unravel》演奏到 **3:17.727** 时，右手要同时弹奏 D5、F5 和 B♭5。将指法从 **2、4、5 指**换成 **1、2、4 指**后，指腹与 D5 键面的间隙从白键宽度的 **69.3% 缩小到 1.2%**。

如果同时起音的不同音高超过十个，动画会保留最高音、最低音，以及中间力度最大的八个音。播放时仍能听到 MIDI 文件中的全部音符。

## 本地运行

在本地运行前，请先安装 Node.js 24 或更高版本。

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

项目代码采用 [Apache 2.0](LICENSE) 协议。详见[手模署名](docs/hand-asset.md)、[视觉效果致谢](docs/visual-credits.md)和[钢琴采样署名与重建说明](docs/piano-samples.md)。改编后的采样与键位映射采用 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 许可。
