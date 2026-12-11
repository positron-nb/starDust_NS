# Finale runbook: new venue to live platform in one session

Round 3 (16 Dec, IIT Bombay): capture an assigned venue, reconstruct it, tag its places and
deploy, all on site. This is the tested path, with the time each step took on our laptop
(RTX 5060 Laptop 8 GB, Ryzen 9, 16 GB RAM).

| Step | Command | Time (test: 12 min video) |
|---|---|---|
| 1. Capture | phone, SOP below | ≈ length of the walk |
| 2. Copy to the laptop | USB cable, into `capture\` | 2–5 min |
| 3. Frames, poses, training, web, place detection | `scripts\venue.ps1` (one command) | **60 min 9 s** (detection 4 min 36 s) |
| 4. Check places | browser, `?space=<id>&edit`: accept detected ones, add the rest | 5–10 min |
| 5. Deploy | `git push` (Vercel) | 2 min |

## 0. Before leaving for the venue

- Laptop, charger, extension board; phone charged, plus a power bank and a USB-C cable.
- `npm install` done, WSL (`wsl -l` shows Ubuntu-22.04) and `tools\colmap` present.
- Run `.\scripts\venue.ps1 -Id dryrun -Name Dryrun -Video <any short video>` once at home.
- The live site must not depend on the venue's Wi-Fi: keep `npm run build` + `npx vite preview` ready as a fallback (step 6).

## 1. Capture (SOP)

- Phone: main 1× lens, 4K 30 fps, **AE/AF lock** (long-press a mid-grey wall), landscape.
- One video per room or corridor section, **4–8 minutes each**. Longer videos only add frames that
  are thinned out anyway (the pipeline keeps at most 700).
- Route per room: entrance view → slow loop along the walls facing the centre (pause 3 s in each
  corner) → inner loop facing the walls → arcs around large furniture → a low pass and a raised
  pass → back to the entrance.
- Corridors: walk the centre line slowly, then come back along one side. Start and end every
  video **inside the doorway of the neighbouring room**, so the videos overlap and COLMAP joins
  them into one model.
- Lighting on, people out of frame where possible, no mirrors pointed at the walk.
- Check the clip on the phone before leaving the room: no shaking, no long stretches of blank wall.

## 2. Copy

Copy the videos (not via WhatsApp: it re-encodes) to `capture\`, e.g. `capture\lhc_a.mp4`,
`capture\lhc_b.mp4`. Keep the originals: they are the raw data.

## 3. One command

```powershell
.\scripts\venue.ps1 -Video capture\lhc_a.mp4,capture\lhc_b.mp4 -Id lhc -Name "LHC Hall 101" -Kind "Lecture hall" -First
```

It prints each stage and its time, and writes `data\runs\lhc\venue_metrics.json`.

Measured on 9 Dec with Room 1's 12-minute 4K video (`-Iters 15000`): frames 2 min 56 s
(1,442 extracted, 873 passed, 700 used), COLMAP 22 min 31 s (700 of 700 registered, exhaustive
matching), training 30 min 0 s, web 8 s, register under 1 s. **Total 55 min 35 s.**
Most of the COLMAP time is exhaustive matching, which grows with the square of the frame count:
`-MaxFrames 450` should roughly halve it (estimate, not yet measured).

| Stage | What happens | Watch for |
|---|---|---|
| frames | sharpest of every 3 frames at 2 fps, GPU decode, quality gate, thinned to ≤ 700 | "passed" well below "extracted" means blur: walk slower next time |
| colmap | camera poses on the GPU, global mapper | registered ≥ 90 %; below 70 % a part of the venue is missing |
| train | Splatfacto in WSL, `-Iters` steps (default 20,000) | log in `data\runs\lhc\train.log` |
| web | SPZ, floor levelling, scale, walk outline, floor grid | room size printed by calibration must be believable |
| detect | OWLv2 finds doors, windows, boards, desks, extinguishers… in every 3rd frame; each box centre is cast into the splats from its camera, and only objects seen from ≥ 3 frames at the same spot are kept | list of suggestions with view counts; `-NoDetect` skips it |
| register | gallery entry, cover, empty places file | — |

- **Resume** after a failure: same command with `-SkipTo colmap|train|web|register` (no `-Video`).
- **Short on time:** `-Iters 10000` (about half the training time, a little softer).
- **Known size** (e.g. a 0.9 m door measured in the model): `-SkipTo web -MetresPerUnit <m per unit>`.
- **Do not** run anything else on the GPU while it works (a browser test crashed COLMAP once).

## 4. Tag places in the browser

```powershell
npm run dev
```

Open `http://localhost:5173/?space=lhc&edit`, click **Step inside**, then:

- **Detected · suggested** lists what the detector found: **↗** glides there to check it, **✓** makes
  it a place, **✕** dismisses it, **Accept all** takes the rest. On Room 1 it found the door and
  both windows within 5–12 cm of the hand-placed labels, plus the wardrobe, work table and
  buckets; wardrobe panels also come up as "door" and are dismissed with ✕.

- **Add place**, then click the object in the room; or, while walking, aim the crosshair and press **P**.
  The click is cast into the splats, so the label sits on the real surface.
- Name it, pick a category (icon follows), add search words (e.g. "toilet, restroom, washroom"),
  set its size. Labels, search, minimap and routes update immediately.
- **Shift+P** moves the selected place to the crosshair; **Glide there** checks the route.
- **Save** writes `public\models\lhc.pois.json` directly (dev server). Unsaved work survives a
  reload (the browser offers to restore it).

Clicking any row (a place or a suggestion) turns the view to it and shows a beacon from the floor
to the object; suggestions also show the detector's photo and a dashed label in the room.

Give every place a real photo (search results and the place card show it; ~1 s):

```powershell
python scripts\poi_photos.py --run-dir data\runs\lhc --manifest public\models\lhc.manifest.json --pois public\models\lhc.pois.json
```

Then check: search finds every place (also in Hinglish: "darwaza", "khidki kahan hai", typos like
"wardobe"), **G** draws a route that goes around furniture, **T** walks it.

## 4b. AR directions (bonus)

Needs an **Android phone with Chrome and ARCore** (Google Play Services for AR); iPhone Safari
has no WebXR AR. It runs on the deployed site (HTTPS), not on `localhost` from a laptop.

1. On the phone open the space, tap **Step inside** and move the 3D view to where you are really
   standing, looking the way the phone points (the space's start = where the capture video began).
2. Tap a place → **📱 Show the way in AR**, allow the camera, hold the phone upright.
3. Gold arrows run along the floor to the place, a beacon marks it, and every place label floats on
   its real object. If the labels sit a little beside their objects, tap ⟲ / ⟳ (3° each).
4. The top card gives the next turn ("Turn left in 2.0 m", "Turn around") and the distance left;
   the phone buzzes on arrival.

Check the alignment on a laptop without a phone: `?space=lhc&arsim` draws the AR scene through a
deliberately turned and shifted AR space over the 3D view; the labels must sit on the objects.

## 5. Deploy

```powershell
npm test
git add public/models/lhc.* public/models/spaces.json public/images/lhc-cover.jpg
git commit -m "Add the LHC venue"
git push origin main
```

Vercel rebuilds in about a minute: `https://stardust-ns.vercel.app/?space=lhc`. Keep each model
under about 90 MB (Vercel Hobby limit 100 MB per file).

## 6. Offline fallback for the demo

```powershell
npm run build
npx vite preview --port 4173
```

Then demo from `http://localhost:4173/?space=lhc`. Record a 2-minute screen capture of the
walkthrough, search and route as a last resort.

## Answers for the Q&A (have the numbers from `venue_metrics.json` ready)

- **Capture efficiency:** one video per room, fixed route, AE/AF lock; overlap at doorways joins rooms.
- **Turnaround:** the stage times above, end to end on one laptop, no cloud.
- **POI detection:** open-vocabulary detector (OWLv2, Apache-2.0) on the capture frames → ray from
  the recovered camera into the splats gives the 3D point → merge across views (≥ 3 frames) →
  suggestions a person confirms in one click. Fully automatic would put wardrobe panels in as
  doors, so a human confirms; search words come with each object type.
- **Path accuracy:** floor grid from the splats themselves (obstacle = splats in the body-height
  band), A* with clearance and wall cost, replanned every 0.3 s; tests check every place-to-place
  route stays on walkable cells.
- **Search:** every word must match a place's name, category or search words; Hindi/Hinglish words
  (darwaza, khidki, almari, seedhi, paani...) map to English ones, filler words ("kahan hai",
  "where is") are ignored, and one or two wrong letters still match.
- **Why the view height is fixed:** splats only look right from heights the video was filmed at.
  Calibration records the filmed heights (5th/50th/95th percentile) and the viewer keeps the eye
  inside them; Room 2 was filmed at 1.30 m median, so its eye moved from 1.60 m to 1.45 m.
- **Floaters:** cropping splats outside the room box was tried and rejected: in Room 1 it removed
  14% of splats but opened black holes in the weakly captured ceiling, which those large outer
  splats were covering.
- **AR navigation:** WebXR `immersive-ar` with a `local-floor` space. One matched pose (the 3D
  view's spot and heading = the phone's when AR starts) gives the turn and shift between AR space
  and the model; heights come from the calibrated floor. The route is replanned on the same floor
  grid twice a second from where the phone is. Checked with a simulated phone whose space was
  turned 63° and shifted 0.8 m: the labels still landed on the objects.
- **Scalability:** frames are capped (700 per run), COLMAP global mapper scales to thousands of
  images, each building section can be its own space in the library; large venues split by floor.
