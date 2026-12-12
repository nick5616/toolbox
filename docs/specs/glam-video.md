# Glam on videos (idea, not a spec yet)

Status: **idea** (written 2026-12-12 so it can be picked up later). It's not approved and nothing here is built. When it becomes a phase, it needs the full SPEC treatment: interfaces, file ownership, tests and acceptance.

**The idea in one line:** the same 174 looks that Glam puts on photos, put on your video clips. The faces are followed through the clip, so ears stay on heads, makeup stays on lips and hair colour stays on hair while people move, turn and talk. Reactions fire when someone actually smiles or winks in the video.

Phase 25 (`docs/specs/phase-25.md`) left this for later (§1 non-goals, §12). Everything below builds on what Phase 25 shipped.

---

## 1. What you'd be able to do

- **In Glam:** drop a video clip (≤ 10 min at first) next to your photos. Pick a look and scrub or play the preview. Export an MP4 with the same audio.
- **In the Video Editor and Edit Studio:** a clip with faces gets a **Glam** effect group in the inspector: the look picker, Amount (keyframable), Faces. A look can start and stop at markers like any effect.
- **Reactions over time:** "Smile Hearts" streams hearts only while the person smiles. "Wink Star" pops a star on each wink. "Kiss Kiss" blows a heart stream from the lips during a kiss.
- **Moving looks for free:** stickers' `motion`, wobble/jelly and particle FX already animate in "Make it move". On video they run on the clip's own time.
- **Pipelines:** the Glam step accepts videos (a look or Mix per clip).

Not in this idea: a live camera (it needs a camera rule change like Flipbook's), recognising who someone is (never), and body or hand effects (hand gestures are a separate later item).

---

## 2. How it would work

### 2.1 Finding faces in every frame
- **Frames come from edit streams**, never `<video>` seeking: the same Annex-B H.264 preview/export tiers Edit Studio makes (`modules/editstudio`, `viz/frames/`), decoded with WebCodecs. Close every `VideoFrame` exactly once.
- **MediaPipe in VIDEO mode:** FaceLandmarker `runningMode: "VIDEO"` with `detectForVideo(frame, timestampMs)`, so landmarks carry over between frames. Use the same pinned models as photos (`<models>/glam/`, sha-verified, no new download).
- **Analysis is a pass over the clip**, like Edit Studio's analysis: a cancellable job that sends frames to the webview's finder worker in order (the RenderHost, `vz1|host` up/down, like `glam-faces`). Progress goes in the tray. Without a window it waits ("Open Toolbox to render").
- **Rate:** landmarks on every frame of the preview tier (≤ 540 short side). This is fast enough on the GPU delegate: Phase 25 measured 0.2–0.4 s per still including set-up, and per-frame VIDEO mode is far cheaper. Hair/skin/person parts at 5 fps, interpolated between, because hair doesn't need per-frame masks. The export tier reuses the preview tier's landmarks, scaled.
- **Small faces:** run the tiler (`glam/track/finder.ts`) on keyframes only, then let VIDEO mode track.

### 2.2 Following a face through the clip (tracking, not recognising)
- **Track IDs by position only:** match faces frame to frame by box IoU and landmark distance (a greedy or Hungarian match with a gating threshold). A face that leaves and comes back gets a **new** track. There are no embeddings, no matching across clips or photos, and no names. This is the "Faces stay private" rule unchanged.
- **Smoothing:** a One Euro filter per landmark coordinate (low jitter at rest, little lag in fast moves), with the pose angles smoothed the same way. Store the raw points. Smoothing is a render-time parameter, so it can be tuned without re-analysing.
- **Gaps:** a face missing ≤ 4 frames is interpolated. Longer gaps end the track, and the look fades out over 150 ms rather than popping.
- **Face pick for video:** "Everyone", "Largest" (per frame), or picked tracks (chips show each track's first clear frame).

### 2.3 Storing it (frozen format to design)
- `cache/glam/<video key>/faces-v1.bin` plus a small JSON index. Never in the DB, job options or logs. "Forget faces" deletes it.
- Sketch: a header (fps, frame count, w, h); per frame, a face count and track IDs; per face, 478 × 2 Float16 points (≈ 1.9 KB), 52 blendshapes as UInt8, the pose as 6 Float16. A 10-minute 30 fps clip with 2 faces is ≈ 70 MB uncompressed, and float16 deltas plus zlib should bring it to ~15–25 MB. Shared Go/TS vectors live in `core/testdata/glam-video-faces.json`, like the photo format.
- Parts maps: a low-res (≤ 256 px) RGB mask stream at 5 fps, stored as a tiny H.264 or PNG sequence in the same folder.

### 2.4 Rendering
- **The passes stay the same nine** (`viz/post/glam*.ts`). Only the payload changes: today each pass gets one frame's points baked into its `layer` JSON. On video that's impossible (one payload per frame). Instead:
  - the clip's face track lives in a texture (points per frame per track, `RGBA16F`, sampled by frame index), read through a new `ClipAux.faces` like `ClipAux.parts` (`g:<clip id>`);
  - the pass payload keeps only the look's layer and the track pick;
  - `glamshape` warps are rebuilt per frame on the CPU (≤ 24 warps per face, cheap) and uploaded as now.
- **Parts map:** `ClipAux.parts` becomes time-aware (the nearest 5 fps mask, cross-faded).
- **Determinism:** a frame is still a function of (project, analysis, size, seed, time). The face track is analysis data, like Edit Studio's beat analysis. Particles use `f.integral`, and reactions use events with a lookback ≤ 8 s (the Visualizer rule).
- **Reactions:** a mood reading per frame (`glam/track/moods.ts`) goes through hysteresis (on at 0.5 for 3 frames, off at 0.35 for 5 frames), and the result is an **event list** per track: `{mood, startMs, endMs}`. "Fires on wink" is then just an event in the lookback window. Overrides per event replace the photo's per-face toggles.
- **Export:** the existing edit worker (`viz/edit/worker.ts`) and the plan kind `edit`. A Glam-only export is an in-memory edit of one clip with the look compiled onto it (`applyGlamPlan` grows a video case), like Color Grader's video path.

### 2.5 UI sketch
- **Glam:** videos sit in the photo strip with a play badge. The stage gets a transport (play/pause, scrub, loop region), and the carousel's live thumbnails show a mid-clip frame. "Finding faces…" shows the analysis progress, and the look can already be previewed on the frames done so far. Exports: Save video, plus "Before / after" as a split-screen video.
- **Editor:** the Glam effect group appears only on clips with an analysis, and otherwise offers "Find faces in this clip". The nine passes stay hidden from the generic effect picker (as now). The group is the user-facing entry.

---

## 3. Budgets to aim for

| What | Target (Windows dev box, preview tier) |
|---|---|
| Face analysis, 1 min of 1080p30 | ≤ 60 s (about real time) |
| Preview playback with a full look | ≥ 30 fps at 540p, ≥ 24 fps at 1080p |
| Export, 1 min 1080p30 with a full look | ≤ 2 min |
| Face data on disk | ≤ 3 MB per minute per face |

---

## 4. Risks and questions to settle in the spec

- **Jitter vs lag:** One Euro parameters need tuning on real clips (talking heads, dancing, a group walking). Make them per-look, because makeup needs steadier points than particles do.
- **Occlusion** (hands over the face, hair across eyes): stickers should hide behind hands. The person mask helps only partly. Maybe add a hands mask from MediaPipe's hand landmarker (≈ 8 MB, a new pinned download).
- **Turning away:** the side-visibility fade already exists for anchors. Paint and makeup need the same yaw fade.
- **Memory:** a texture holding a 10-minute track is large. Window it (±10 s around the playhead) and stream the rest.
- **Clip length cap:** start at 10 minutes and raise it once the budgets hold.
- **Mixed frame rates:** analysis runs on the edit stream's CFR timeline, so this is already solved by the stream tiers.
- **QA fixtures:** public-domain video (NASA has plenty: crew interviews, ISS broadcasts), pinned by URL and sha256 in a fixtures script like `glam-qa-fixtures.mjs`, downloaded into `.dev/` only.
- **GlamLab for video:** render each look at 5 moments of a fixture clip into sheets, plus a jitter metric (mean landmark speed while the head is still).

---

## 5. Rough work packages (for when it becomes a phase)

1. **Track format + store** (Go + TS, frozen vectors), with Forget faces covering videos.
2. **Video analysis** (job + webview worker in VIDEO mode, tracker, smoothing, mood events).
3. **Render plumbing:** `ClipAux.faces`, time-aware parts, per-frame warps, payload split.
4. **Glam UI for videos:** strip, transport, exports.
5. **Editor integration:** the Glam effect group, the "Find faces" action, keyframable Amount.
6. **Pipeline step:** accept videos.
7. **GlamLab video mode + fixtures + budgets.**
