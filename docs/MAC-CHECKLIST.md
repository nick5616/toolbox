# Mac verification checklist

Everything from Phases 3–6 that can only be checked on the Mac (Apple Silicon). Work top to bottom; each step says what you should see. If a step fails, note its number and send the log (see the end).

## 0. Build and start

1. In the repo: `cd frontend && npm install && cd .. && wails3 task common:generate:icons && wails3 build`.
   Expect: `bin/Toolbox.app` builds with no errors.
2. Open `bin/Toolbox.app`.
   Expect: the window opens; on a fresh Mac the **setup screen** ("Which tool packs do you want?") shows first.

## 1. Tool packs (Phase 5)

3. On the setup screen, check the cards: Media, Music, Image, Speech, Documents, Local Chat.
   Expect: sizes in GB/MB on every card; if Homebrew FFmpeg is installed, the Media card says "found on this PC" for FFmpeg.
4. Select **Media** only and click **Install**.
   Expect: the card's meter fills; it finishes "Ready" with no Gatekeeper prompt.
5. Terminal: `~/Library/Application\ Support/Toolbox/bin/ffmpeg/ffmpeg -version` and `…/bin/deno/deno --version` (skip ffmpeg if step 3 found a system copy and it was skipped).
   Expect: `ffmpeg version 9.0.2 …` and `deno 2.9.8`.
6. Convert a short video to MP3 in **Converter**, and download a YouTube link in **Downloader**.
   Expect: both jobs finish.
7. Record the real on-disk sizes: `du -sk ~/Library/Application\ Support/Toolbox/bin/*` and send them (the catalog has estimates for yt-dlp, ExifTool, the upscaler and llama.cpp on Mac).
8. Settings → Tool packs → **Move…** the tools folder to an external drive. Restart when asked.
   Expect: the app restarts; a **Stem Splitter** job on a song works afterwards (this checks the engine still runs after its folder moved).
9. Quit, unplug that drive, start the app.
   Expect: a warning banner "Your tools folder … isn't available" with **Choose folder…**. Plug the drive back in and restart.

## 2. Local Chat (Phase 5)

10. Install the **Local Chat** pack (or Settings → Dependencies → Chat engine, then download Qwen3 4B in Local Chat).
    Expect: no Gatekeeper prompt for `llama-server`.
11. Ask "What is 17 × 23?".
    Expect: an answer streams; the footer shows tokens/s and **GPU** (Metal).
12. Memory guidance: with 8 GB of RAM use Qwen3.5 2B; with 16 GB or more any model works. Note how much free memory Activity Monitor shows while it answers.
13. Terminal while it's answering: `lsof -iTCP -sTCP:LISTEN -P | grep -i llama`.
    Expect: exactly one line, bound to `127.0.0.1`. After quitting the app the line is gone.

## 3. OCR (Phase 5)

14. OCR a scanned PDF with "Searchable PDF".
    Expect: open the output in Preview; text can be selected and searched, and it lines up with the words on the page.

## 4. Clipboard, hotkeys, tray, login (Phase 3)

15. Menu bar: the Toolbox tray icon is a monochrome template icon that adapts to light/dark menu bars.
16. Settings → Clipboard: turn on recording. Copy some text in another app, then press **⌘⌥V**.
    Expect: the clipboard popup appears with the copied text at the top.
17. Settings → General: turn on **Start at login**, log out and back in.
    Expect: Toolbox starts in the menu bar.
18. Install ExifTool (Image pack or Settings → Dependencies), then read metadata of a photo in **EXIF**.
    Expect: it works with the system Perl.

## 5. Auto-paste, upscaler, background removal, icons (Phase 4)

19. Settings → Clipboard: turn on **Auto-paste**. Follow the Accessibility prompt and allow Toolbox.
    Expect: picking an item in the popup pastes it into the previously focused app.
20. Rebuild the app (`wails3 build`) and repeat step 19.
    Expect: macOS may require removing and re-adding Toolbox in System Settings → Privacy & Security → Accessibility. Note whether it did.
21. Upscale a photo 4× in **Upscaler**.
    Expect: it uses the GPU (MoltenVK). Note how long the first run takes (shader compilation) and the second.
22. Remove the background of a portrait with **Best**.
    Expect: it finishes; note peak memory in Activity Monitor (expected 6–7 GB).
23. Check the app icon in the Dock and Finder.
    Expect: the Toolbox icon, not a generic one. If generic: `wails3 task common:generate:icons` on the Mac, rebuild.

## 6. Media playback and the Phase 6 tools

24. Open a 1080p MP4 in **Video Trimmer** and press Space, then drag the playhead to the middle.
    Expect: it plays and seeks within about a second. **This is the most important Phase 6 check**: if the player stays black or never starts, note it (WKWebView refusing media from the app's own URL scheme) and continue; exports still work.
25. Open an MKV or HEVC file in the Trimmer.
    Expect: HEVC MP4/MOV plays directly; MKV shows "Preparing a preview copy…" and then plays.
26. Trim 10 s in **Fast** and in **Precise** mode.
    Expect: both outputs play in QuickTime; Precise starts on the exact frame.
27. **Subtitles**: generate subtitles for a short Japanese or Chinese clip, then **Burn into the video**.
    Expect: the characters render (font fallback through CoreText), not boxes.
28. **Audio Cleanup**: Preview 10 s with Voice isolation on a noisy recording, switch Original/Cleaned while playing.
    Expect: the switch keeps the position; the cleaned side is clearly quieter between words.
29. **Lyric Video**: render a 9:16 preview with the karaoke fill.
    Expect: the highlighted words sweep in time with the singing.
30. **Redact** a group photo and a 1-minute 1080p video (faces and plates on), and **Object Eraser** a small object on a large photo with **Best**, twice.
    Expect: all finish. Note the video's "Finding faces and plates" time (Windows: 78 s, target ≤ 90 s) and both erase times (Windows: the first includes a 20–45 s model load; the second ≈ 4 s for 12 MP, target < 10 s).

## 7. Visualizer (Phase 7)

31. **Visualizer**: analyze a song with Separate instruments on, then play the Design preview.
    Expect: the visuals move with the music and stay in sync with the audio.
32. Render the whole song at 1080p.
    Expect: the render log says `h264-hw`; note the "×N real time" (target ≥ 2×).
33. Start another render and hide the window to the tray until it finishes.
    Expect: it finishes; the video plays in QuickTime.
34. Render a 4-minute song at 1080p and note the time from "Rendering visuals" to done.
    Expect: no "renderer stopped responding" error (this measures the raw-message transport on macOS).
35. Add pasted lyrics (one line in Japanese) and use the **Lyric Stage** preset.
    Expect: the words render in the chosen font; the Japanese line falls back to a system font, not boxes.
36. **Over the video**: an iPhone 9:16 HEVC clip with **Clean Captions**.
    Expect: the output keeps the rotation, size and sound.
37. Quit, then start Toolbox from Terminal with `TOOLBOX_VIZ_FORCE_JPEG=1` and render 10 s.
    Expect: the render log says `jpeg` and the clip plays.

## 8. Pipelines (Phase 8)

38. Make a pipeline from the **Product photos** template, turn on **Watch a folder** on a new folder, then copy 3 photos into it from Finder.
    Expect: one run starts with all 3 once they finish copying; the WebP files appear in the Library.
39. Run **Clip for social** on a link.
    Expect: the Trimmer opens with the video and a "waiting" bar on top. Export a part: the run carries on by itself.
40. Start a pipeline with a Check step, hide the window to the tray, and wait.
    Expect: the tray menu shows "<name> needs you"; clicking it opens Pipelines → Runs.
41. Run **Music video** on a song and hide the window to the tray.
    Expect: the run finishes; the video plays.

## 9. Creator tools (Phase 8 Part B)

42. **Photo Composer**: new 4:5 composition with a HEIC photo from Photos as the background; add 2 photos, Remove background on both, Layouts → Scatter, add a text layer, Export JPG.
    Expect: the HEIC loads upright; cut-outs have white outlines and shadows; the exported image looks like the editor; text uses the chosen font.
43. **Video Editor**: Quick vlog with 4 iPhone clips (one recorded in portrait) and a song, cut on the beat; play the preview, then Render preview, then Export.
    Expect: the portrait clip is upright; cuts land on the beat; the exported video plays in QuickTime with music and titles.
44. **Post Builder**: a 4:5 carousel with 3 photos (one HEIC, one with location), the composition and the vlog; Export, then AirDrop the folder to the phone and start a post with it.
    Expect: files are 01…05 in order, 1080×1350, upright, and the location isn't in the photos (check in Photos → Info).

## 10. Edit Studio (Phase 9)

45. **Decode bench**: start with `TOOLBOX_VIZLAB=1 TOOLBOX_VIZLAB_DECODE=1 TOOLBOX_VIEW=vizlab` (sandbox env vars as in step 0).
    Expect: `<support>/tmp/vizlab/decode.json` appears. Send it back: it has decode fps for 1 and 4 streams at 540p and 1080p, and whether direct `VideoFrame` upload works in WKWebView.
46. Install the **Music edits** pack in Settings → Tool packs.
    Expect: the listed download size is close to what it downloads (engine already installed: ≈ 171 MB of models).
47. **New edit** (9:16, 30 fps) with a song from Music. Analyze with "Detect" words, pick a 30 s range on a chorus, add 4 iPhone clips (one portrait, one HDR) and a HEIC photo, then Auto-fill → Drop slam.
    Expect: lanes show beats, kicks, snares and the drop; the clips prepare (badges go away); the preview plays at ≥ 28 fps (readout under the preview) with cuts on kicks; the portrait clip and the HEIC photo are upright; the HDR clip isn't washed out.
48. On one clip: Cut-out → People, then Split subject, add Stroke 6 px white, turn Captions on with **Behind subject**.
    Expect: the cut-out follows the person; the words pass behind them; note the matte time per second of video.
49. On another clip: Cut-out → Select a subject, click the subject, Try, then Make cut-out.
    Expect: the Try mask covers the subject; note the time (MPS) for the whole matte.
50. Export at 1080 and again at 60 fps (Project → fps 60, wait for re-preparing).
    Expect: both videos play in QuickTime; cuts and flashes land on the beat; note each export's speed (shown in the job).

## 11. Flipbook: camera and microphone (Phase 22)

Needs the Phase 22 build. Use a real camera and microphone here (only on the Mac; development uses fake devices).

51. Open **Flipbook**, start **Shoot stop-motion** and press the camera button.
    Expect: macOS asks "Toolbox would like to access the camera" with the text "Flipbook uses the camera only while you're in Shoot mode."; after Allow the live picture shows and a red **Camera on** badge sits on the hinge and in the tool header.
52. Leave Shoot mode (Esc), then switch to another app and back.
    Expect: the badge is gone as soon as you leave Shoot mode, and the camera light goes off. Re-enter Shoot mode, minimise the window: the light goes off; restore it: "Camera paused — click to resume".
53. Shoot 3 frames with Enter, then 5 more with the interval timer (every 2 s).
    Expect: frames appear in the reel, the ghost of the previous frame lies over the live picture, and the picture is upright and not mirrored unless Mirror is on.
54. System Settings → Privacy & Security → Camera: turn Toolbox off, then try Shoot mode.
    Expect: "Toolbox isn't allowed to use the camera." with **Open camera settings**, which opens that System Settings page; turn it on again and Try again works.
55. Open the Sound drawer and press the mic button to record a sound.
    Expect: macOS asks for the microphone with "Flipbook uses the microphone only while you record a sound."; a red **Mic on** badge shows only while recording; the recording lands in the bin and plays back. Repeat step 54 for the microphone (**Open microphone settings**).
56. Quit Toolbox while the camera is live.
    Expect: the camera light goes off with the app. Terminal: `lsof | grep -i AppleCamera` shows nothing for Toolbox afterwards.
57. Confirm nothing else uses them: start Toolbox with Flipbook never opened and check Activity Monitor / the menu bar's privacy dots over a few minutes.
    Expect: no camera or microphone indicator from Toolbox at any time outside steps 51–56.

## Logs to send back

- `~/Library/Application Support/Toolbox/logs/toolbox.log` (and `toolbox.log.1` if present).
- The numbers from steps 7, 12, 21, 22, 30, 32, 34, 47, 48, 49 and 50, what step 24 showed, and `decode.json` from step 45.
- For any failed step: its number, what you saw, and a screenshot if it's visual.
