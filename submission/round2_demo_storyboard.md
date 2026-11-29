# Round 2 narrated video: storyboard and recording guide (target 4:30, allowed 3:00–5:00)

The organisers' README for `video/` sets the rules:

- One file, named `walkthrough_video_<TeamID>.mp4` (ours: `walkthrough_video_TM-AFF7A2B2207.mp4`).
- 3:00 to 5:00 minutes, narrated in **our own voice**. No AI or text-to-speech voice.
- It must cover:
  1. **Approach:** the capture SOP being followed on the phone, the reconstruction pipeline, the
     tools used, and our own contribution.
  2. **Final 3D model:** the live web app URL in the browser, a WASD + mouse walkthrough across
     **all rooms**, the minimap position, POI click labels, search, and the obstacle-avoiding
     navigation path.

Every shot shows the real system: the same branch, model and live site as the abstract. Label
any sped-up footage on screen as "×N speed".

## Recording setup

- **Browser.** Desktop Chrome or Edge, full screen (`F`), 1920×1080. Record with OBS Studio or
  Xbox Game Bar (`Win+Alt+R`) at 30 or 60 fps. Turn notifications off (Focus Assist).
- **Link.** Show https://stardust-ns.vercel.app in the address bar in the first browser shot.
  Hard-refresh (`Ctrl+Shift+R`) once before recording so the newest version loads.
- **Pointer lock.** Click **Step inside** in the real browser, not an embedded preview, so
  mouse-look and the aiming crosshair work.
- **Eye height.** Do not press `E` (raise eye level). The model is only reliable at the heights
  the phone filmed, and higher views show ghosting.
- **Phone footage.** For the SOP shot, film a teammate recording a room on the phone (or use the
  first seconds of a raw video) so the loops and the AE/AF lock are visible.
- **Narration.** Your own voice, about 140 words per minute. Recording it separately and laying
  it over the video is fine.

## Shot list

| Time | Shot | On screen | Narration (draft, say it in your own words) |
|---|---|---|---|
| 0:00–0:15 | 1. Hook | Title card "StarDust · Team TM-AFF7A2B2207", then the live site loading | "We are team StarDust. We turn ordinary phone videos of our own rooms into a 3D space you can walk through, search and get directions in, right in the browser." |
| 0:15–0:55 | 2. Capture SOP on the phone | Teammate filming: AE/AF lock long-press, then the loops at chest, waist and raised height, a corner pause, and walking through the door into the corridor. Overlay: "4K 30 fps · 1× lens · AE/AF locked · 4 loops · 3 heights". Flash `capture_log.csv`. | "Capture is one video per room plus one for the corridor, following our SOP: main lens, exposure and focus locked, slow loops at three heights so every surface is seen from many places, a pause at every corner, and each video logged unedited." |
| 0:55–1:45 | 3. Reconstruction pipeline and tools | The architecture diagram from the abstract. The frame counts (room2: 1,803 frames → 1,486 after the blur check → 1,474 registered by COLMAP). The old-vs-new comparison image. | "Our scripts pick the sharpest frames and reject blurred ones. COLMAP recovers the camera poses on the laptop GPU. nerfstudio's Splatfacto with gsplat trains a 3D Gaussian Splatting model; we added pose refinement, exposure correction and anti-aliasing, which removed the colour blotches you see on the left. The model is compressed to about 25 MB, and every tool we use allows commercial use." |
| 1:45–2:05 | 4. Own contribution | A short list on screen (from page 5 of the abstract) | "What we wrote ourselves: the capture SOP and quality gate, the memory-saving training launcher, calibration from the camera path, the walkable-floor grid built from the splats, A* routing, search, the place labels, and the whole web viewer." |
| 2:05–2:45 | 5. Live app and walkthrough across all rooms | Address bar with the URL. Scroll the front page: hero, then the gallery of spaces. Click Room 02: its picture grows into the lobby and turns into the live room. Step inside, walk with WASD and mouse, and point at the minimap arrow moving. Use the Rooms menu (or "All spaces") to open Room 03 and walk there too. | "This is the live site. Every space we captured is in this gallery. I open a room, walk with WASD and look with the mouse, and the minimap in the corner shows where I am. From the Rooms menu I go straight to the next room." |
| 2:45–3:15 | 6. POI click labels | Labels on the objects. Click **Study desk**: the card shows name, category, description and walking distance. Aim the crosshair at the **Window**: the aim label appears. | "Places are anchored on the real objects. Click one, or simply aim at it, and you get its name, a description and how far it is to walk." |
| 3:15–3:45 | 7. Search | Press `/`. Type `hoodie` → *Jacket hooks*, `exit` → *Door*, `almirah` → *Wardrobe*. Press Enter: the view turns towards the wardrobe and a route appears. | "Search understands names, categories and what is actually there: 'hoodie' finds the jacket hooks, 'almirah' the wardrobe. Picking a result turns me towards it and plans a route." |
| 3:45–4:20 | 8. Obstacle-avoiding path | Select **Window desk**, press `G`: the gold route bends around the foot of the bed. Walk off the route: it replans. Walk into the bed: you stop and slide along it. Press `T`: auto-walk follows the route to "You have arrived". | "The path never crosses furniture. We build a walkable-floor grid from the splats themselves and run A* on it, keeping to the middle of the walkway. If I wander off it replans, and I cannot walk through the bed. Auto-walk takes me there." |
| 4:20–4:40 | 9. Close | GitHub `round2` branch, `npm test` passing, one line of limits | "Everything is in the round2 branch with tests and documentation. Limits: each room is its own model, and the view is only reliable at the heights we filmed. Thank you." |

## Checklist before export

- [ ] Duration between 3:00 and 5:00; file named `walkthrough_video_TM-AFF7A2B2207.mp4`
- [ ] Narration is our own voice throughout (no AI or text-to-speech)
- [ ] The SOP being followed on the phone, the pipeline, the tools and our own contribution are covered
- [ ] Live URL visible; walkthrough in **every** room, minimap, POI click, search and an obstacle-avoiding path are each clearly visible
- [ ] Numbers spoken match the abstract
- [ ] No private information visible on screen
- [ ] Uploaded to the Drive `video/` folder, shared as "Anyone with the link can view", and playback tested in an incognito window
