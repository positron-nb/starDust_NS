# Capture SOP: smartphone to Gaussian-splat room

This standard operating procedure (SOP) defines how a non-expert captures an indoor space with only a smartphone so that the Namma Space pipeline (COLMAP followed by Splatfacto) can reconstruct it without any manual 3D modelling. Each rule says why it exists, because each one maps to a known failure mode of Structure-from-Motion or Gaussian splatting.

---

## 1. Choose the space

| Choose | Avoid | Why |
|---|---|---|
| Complete rooms of 10–30 m² each, plus the corridor that joins them. **One video per room or corridor** | Single objects, or several rooms in one take | The rules ask for complete rooms, not objects. One video per space keeps each COLMAP model well connected, and the corridor video links the spaces (§9). |
| Furnished, with posters, books, rugs and plants | Bare white rooms, glass walls, large mirrors | SfM needs distinctive texture to match features. Reflections create "phantom rooms" behind mirrors. |
| A room you can light evenly and keep still for about 5 min | Rooms with people, pets, ceiling fans or TVs playing | Anything that moves breaks multi-view consistency and produces floaters. |
| A space with no private material on show | Visible documents, family photos, screens with personal data | The model is published publicly. |

**Before capture (2 min):** switch on all lights, close curtains if direct sun creates hard patches, turn off fans and screens, and put away or turn face-down anything private, including photos, documents and mail. Tidy cables. Keep doors in the pose they will have in the model. Mirrors can be partially covered with a cloth.

## 2. Phone settings

| Setting | Value | Reason |
|---|---|---|
| Lens | Main **1×** wide lens. Do not switch lenses mid-capture | One consistent intrinsic camera model. The ultra-wide has strong distortion and lower sharpness. |
| Mode | **Video, 4K at 30 fps** (1080p at 60 fps acceptable) | Video gives dense, overlapping viewpoints. 4K leaves room to downsample. |
| Stabilisation | Standard OIS or EIS **on**. Avoid "Action/Super steady" modes | Super-steady crops and warps frames, which changes the effective intrinsics. |
| HDR / exposure | Lock exposure and focus (long-press on a mid-grey wall). Disable auto-HDR if possible | Frame-to-frame brightness changes appear as colour flicker in the splats. |
| Zoom | None | Changing focal length breaks the single-camera assumption. |
| Orientation | Hold the phone in one orientation (landscape preferred) for the whole capture | Mixed resolutions are rejected by `check_images.py`. |
| Photos alternative | 120–250 photos, main lens, same settings, ≥ 70 % overlap | Use for very low light, where video blurs. Run with `-Matching exhaustive`. |

## 3. Movement rules

1. **Walk slowly:** about 0.3 m/s, or roughly one small step per second. Rotate slowly, taking at least 6 s per 90°.
2. **Translate, don't pivot.** Pure rotation on the spot gives COLMAP no parallax. Always move sideways while turning.
3. **Film the main loop at chest height (≈ 1.3 m),** pointed slightly downward (≈ 10–15°) so that floor and furniture stay in frame. The floor anchors the up axis. Add one shorter loop at waist height (≈ 0.9 m) and one with the phone raised (≈ 1.6–1.7 m), both tilted down (§4). The model only looks right from heights the phone actually filmed. In room2 every frame was between 0.86 m and 1.62 m, so views from higher up show overlapping ghosts.
4. **Keep 1–3 m from surfaces.** Very close shots lose context, and far shots lose detail.
5. **Overlap:** every surface must appear in at least 3 viewpoints from different positions.
6. Hold **3–5 s still at each corner** while slowly tilting up to the ceiling line and down to the floor.

## 4. Capture route (repeatable, about 4 min for a 15 m² room)

```
      wall C
   ┌───────────┐
   │ 3 ◄─── 2  │       Loop 1 (outer): perimeter, camera facing the room centre
 D │ │      ▲  │ B     Loop 2 (inner): half-way to the centre, camera facing the walls
   │ ▼      │  │       Loop 3: details. Furniture at two heights, door and entrance
   │ 4 ───► 1  │
   └──[door]───┘
      wall A (entrance)
```

1. **Start at the entrance (0:00–0:10).** Stand in the doorway and record the whole room from outside in. This frame becomes the natural start pose of the walkthrough.
2. **Loop 1, outer perimeter (≈ 60 s).** Walk the walls clockwise 1–4, about 0.5 m from the walls, with the camera facing the room centre. Pause at each corner (§3.6).
3. **Loop 2, inner loop (≈ 60 s).** Walk a smaller loop half-way to the centre, now facing outward toward the walls. This captures the walls head-on and closes the loop for COLMAP.
4. **Loop 3, furniture and occluded areas (≈ 30–45 s).** Arc around large furniture (sofa, bed, table) at chest height, then once lower (≈ 0.8 m) to see under and around them.
5. **Loop 4, high pass (≈ 45 s).** Repeat the outer loop with the phone raised to about 1.6–1.7 m, tilted 20–30° down. This covers the eye heights a visitor uses in the viewer, and the tops of wardrobes, beds and shelves.
6. **Finish where you started**, facing the entrance. This revisits early frames, which helps loop closure.

## 5. Avoiding common failures

| Problem | Symptom in the model | Prevention |
|---|---|---|
| Motion blur | Smeared texture, missing cameras | Move slowly. Light the room well. `extract_frames.py` keeps the sharpest of every 3 frames, and `check_images.py` rejects the rest. |
| Reflections (mirror, glass, glossy TV) | Ghost geometry behind the surface | Cover or angle away from mirrors. Turn off the TV. Accept some view-dependent shine. |
| Textureless regions (plain walls, ceiling) | Holes, floaters or COLMAP failure | Include furniture or edges in every frame. Never film a blank wall alone. Tape a few A4 printouts to large blank walls if needed. |
| Moving objects (people, pets, curtains, fans) | Semi-transparent ghosts | Clear the room. Close windows. Turn off fans. |
| Exposure changes (window light) | Colour flicker, blotches | Lock AE/AF. Avoid filming directly into bright windows. |
| Pure rotation | Unregistered frames | Always translate while turning (§3.2). |

## 6. Extract, inspect and downsample frames

```powershell
# 1) Put the video in capture\ (git-ignored), e.g. capture\room.mp4
# 2) Extract 2 fps, keeping the sharpest of each 3 candidates, max width 1600 px
python scripts\extract_frames.py capture\room.mp4 data\runs\room-v1\images --fps 2 --max-width 1600
# 3) Quality-check; move blurred, dark, textureless or duplicate frames aside
python scripts\check_images.py data\runs\room-v1\images --move-rejects
```

```bash
python3 scripts/extract_frames.py capture/room.mp4 data/runs/room-v1/images --fps 2 --max-width 1600
python3 scripts/check_images.py data/runs/room-v1/images --move-rejects
```

**Targets:** 150–400 usable frames (`check_images.py` exits with code 3 below `--min-frames`, default 40, and the pipeline stops). A rejection rate below 20 % is good. If more than 30 % are rejected for blur, re-capture more slowly or in better light. Open `data/runs/room-v1/images_rejected/` and spot-check that the rejects really are bad, and adjust `--blur-rel` if not. Width 1600 px balances COLMAP accuracy against the Splatfacto memory budget (8 GB GPU).

## 7. Run reconstruction and verify

```powershell
# Local (needs nerfstudio + COLMAP on PATH, see docs\environment.md)
.\scripts\run_reconstruction.ps1 -Video capture\room.mp4 -RunId room-v1
# or hosted GPU: open notebooks\namma_space_colab.ipynb in Google Colab
```

**Verification checklist:**

- [ ] `data/runs/<RunId>/processed/transforms.json` exists. The pipeline stops automatically below a **registration ratio of 0.7**; aim for **≥ 0.8**. Below that, check the COLMAP log and re-capture weak areas.
- [ ] Training finished at the configured iteration count, with no NaN loss.
- [ ] `exports/splat.ply` opens. `data/runs/<RunId>/splat_info.json` reports a plausible splat count (typically 0.3–3 M) and `non_finite` close to 0.
- [ ] In the viewer (`npm run dev`, then `/?calibrate&manifest=models/<RunId>.manifest.json`), the walls are vertical, the floor is level, the room is not mirrored, and furniture is recognisable from the entrance view and from each corner.
- [ ] A known dimension (door ≈ 2.0 m high) roughly matches after setting `scale`, which makes walking speed and eye height feel natural.

## 8. Record the run (fill `submission/metrics.md`)

`run_reconstruction.ps1` and `run_reconstruction.sh` write `data/runs/<RunId>/run_metrics.json` automatically (same schema on both; sizes in exact bytes). Copy the measured values; do not estimate them.

| Metric | Source |
|---|---|
| Video duration and resolution | `extract_report.json` and phone metadata |
| Frames extracted, kept, rejected (with reasons) | `extract_report.json`, `quality_summary.json` |
| Registered cameras and ratio | `run_metrics.json → registered_cameras, registration_ratio` |
| COLMAP, training and export times | `run_metrics.json → *_seconds` |
| GPU used | `nvidia-smi` output (local or Colab) |
| Splat count; PLY and web model size (bytes) | `splat_info.json`, `run_metrics.json → export_ply_bytes, web_model_bytes` |
| Viewer load time and FPS | Viewer HUD (Load, FPS), measured on the deployed URL |
| Quality observations | Screenshots from entrance, each corner, and furniture close-ups |

## 9. Several rooms and the corridor between them

The submission covers complete rooms, never single objects. Capture them in this order:

1. **Plan the sequence.** Start in one room, go out through its door into the corridor, then into
   the next room. Write the order down. Each file is named `R<nn>_<floor>_<Room>.mp4`, for example
   `R01_GF_HostelRoom.mp4`, `R02_GF_Corridor.mp4` and `R03_GF_CommonRoom.mp4`.
2. **One video per room,** following §3–§4 (four loops, about 4–6 min for a 10–20 m² room).
3. **Corridor video (2–3 min).** Start inside the doorway of the previous room, so its first
   seconds overlap with that room's video. Walk the corridor slowly at chest height, filming
   both walls, and end inside the doorway of the next room.
4. **Doors.** Leave every door between the spaces open and in the same position in all videos.
5. **Log.** After each video, note the phone's original file name, the room, the floor, the
   lighting and the duration in `capture_log.csv`. Copy the files to the laptop unedited (no
   trimming, filters or re-encoding).

Each video is reconstructed as its own model and appears as a separate space in the viewer's
space library (`public/models/spaces.json`). Joining them into one model is §10.

## 10. Joining rooms into one model (future work)

Two routes, neither used yet: run COLMAP once on the combined frames of all videos with
vocabulary-tree matching, or reconstruct rooms separately and align them through the shared
doorway frames with a similarity transform.
