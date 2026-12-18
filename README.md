# Virtual Piano

Play a 61-key piano in your browser or open a MIDI file and watch two animated hands perform it. Slow down a run, pause on a chord, or click an earlier point on the timeline to see how the fingers prepare for the next notes.

[Play in the browser](https://tako-piano.netlify.app/) · [Watch the hands in motion](screenshots/unravel-hands.mp4) · [Run locally](#run-locally)

![Eight notes sounding together in Unravel. Three left-hand fingers play a G minor chord while all five right-hand fingers span an octave on the 3D keyboard.](screenshots/unravel-eight-note-chord.png)

**Unravel · Animenz arrangement · 1:57.500**

Follow the three falling notes on the left down to G3, B♭3 and D4. On the right, the thumb and little finger stretch from G5 to G6. Inside that octave, the index finger plays A5 near the front of the keyboard while the middle finger reaches farther in for B♭5. The ring finger takes D6.

## Watch the fingering change

Choose **Unravel - Animenz**, turn on **3D · Hands** in the upper left, and cycle the speed to **0.5×**. Click the progress bar just before one of these passages and press **Space** to pause.

| Time                                                 | What to watch                                                                                                                                  |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [0:31.136](screenshots/unravel-bass.png)             | The left hand repeats G2–D3–G3 while the right holds four notes. The right thumb takes A3, below middle C.                                     |
| [1:49.091](screenshots/unravel-black-octave.png)     | The right wrist moves forward for a B♭ octave. The thumb lands just past the front edge of the black key and the little finger reaches deeper. |
| [1:57.500](screenshots/unravel-eight-note-chord.png) | All five right-hand fingers play at once. Watch the hand keep its octave span as the eight-note chord repeats.                                 |

### How the hands work

- **Fingering from MIDI.** The [planner](src/performance/plan.ts) tries several ways to divide each chord between the hands. It weighs finger reach, recent hand positions and upcoming attacks. The split can move across middle C in either direction.
- **One finger per key.** Up to ten distinct keys starting at the same millisecond receive separate fingers. Duplicate strikes on the same key count once. For larger chords, the animation keeps the lowest and highest notes and the eight strongest inner notes. Audio follows the full MIDI performance.
- **Moving keys and wrists.** [Three.js renders the keyboard](src/performance/keyboard.ts) with raised black keys and separate key travel. The [hand rig](src/performance/rig.ts) bends the finger joints, lifts the wrist between gestures and adjusts the reach for black keys. [Contact checks](src/performance/contact.ts) use the deformed hand mesh to catch fingers brushing a neighboring key.
- **Replay any passage.** The hands, falling notes and keys share the playback timeline. Seeking directly to a chord reconstructs the pose without replaying the song from the beginning.

## Play your own music

Choose one of **17 built-in arrangements** or use **Upload** to add a MIDI file. Uploaded songs are saved in this browser. For manual playing, use the computer keyboard, click the keys or tap the screen. Switch to **2D · Keys** for a simpler view.

| Control       | Action                                    |
| ------------- | ----------------------------------------- |
| Space         | Play or pause                             |
| ← / →         | Jump back or forward 10 seconds           |
| Progress bar  | Seek to a passage                         |
| Speed         | Cycle between 0.5× and 2×                 |
| Playback mode | Repeat one song, play the list or shuffle |

Tone.js plays Salamander Grand Piano samples. The browser downloads them from OnlinePianist, so the first playback needs a network connection. If the 3D view cannot load, the 2D keyboard remains available.

## Run locally

Use Node.js 24 or newer and npm. The hand model is included, so Blender is optional.

```sh
git clone https://github.com/takosenpai2687/virtual-piano.git
cd virtual-piano
npm ci
npm run dev
```

Open the address printed by Vite, usually `http://localhost:5173`. To add a built-in song, put a `.mid` file directly in [public](public/) and restart Vite. Run `npm run build` to type-check and build into `dist/`, then `npm run preview` to test that build.

## Check a performance

The animation proposes a fingering. MIDI alone cannot identify the exact fingers the original pianist used. The visible keyboard covers **C2–C7**. Notes outside that range can still sound, and fast jumps or unusually wide chords can leave a fingertip short of its key.

```sh
node scripts/check-hands.mjs --report-misses
```

The [regression suite](scripts/check-hands.mjs) checks every planned attack and samples the animated mesh. The distinction matters because a finger can line up with a black key but land in front of it.

| Check across the 17 bundled pieces                                   | Result             |
| -------------------------------------------------------------------- | ------------------ |
| Distinct key attacks assigned to fingers                             | 52,572 of 52,572   |
| Sampled poses passing hand separation and keyboard clearance checks  | 1,367 of 1,367     |
| Sampled black-key contacts within width, depth and height tolerances | 900 of 930 (96.8%) |

The [30 recorded misses](https://github.com/takosenpai2687/virtual-piano/commit/9b1f38d193a542359a1a476205d5def341eed6b0) include the song, timestamp, finger, MIDI key and measured offsets. For the original experiments and design trade-offs, see the [design notes in Chinese](docs/piano-performance-design.md).

## License and credits

The code is licensed under [Apache 2.0](LICENSE). The [hand asset notes](docs/hand-asset.md) credit Pablo Mesquida and Blender Studio and describe the unresolved redistribution rights for the modified rig. Check the terms for the hand model, MIDI arrangements and piano samples separately before redistributing them.
