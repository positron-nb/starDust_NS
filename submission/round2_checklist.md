# Round 2 submission checklist (hard deadline: 30 Nov 2026)

Source: the organisers' Round 2 submission guidelines and their sample Drive folder
`T0000_TeamExample`. Our Drive folder is `TM-AFF7A2B2207_StarDust`; its layout is in
`submission/round2_drive/README.md`.

## Mandatory items (missing any of these means the submission is not evaluated)

| Item | Status | Where |
|---|---|---|
| `links.txt` with exactly the 6 keys (`DRIVE_FOLDER`, `LIVE_WEB_APP`, `GITHUB_REPO`, `ABSTRACT_PDF`, `WALKTHROUGH_VIDEO`, `RAW_CAPTURE_FOLDER`) | Done: all 6 filled; the Drive copy holds the real links (the repo copy keeps placeholders so the Drive links stay out of the public repo) | `submission/round2_drive/links.txt` |
| Abstract PDF, ≤ 5 pages, page 1 starts with team ID, team name and every member's name, college, current year and programme | Done, 5 pages, no TODOs; uploaded to the Drive folder | `submission/round2_abstract/abstract_round2.html` → `Abstract_TM-AFF7A2B2207.pdf` (`scripts/render_pdf.ps1 … -MaxPages 5`) |
| Raw capture: unedited videos named `R<nn>_<floor>_<Room>.mp4` and `capture_log.csv` with one row per file | Done: `R01_1F_Room1.mp4` (8.7 GB) and `R02_1F_Room2.mp4` (10.8 GB) uploaded unedited (byte sizes match), log complete. Room 2's original phone file name was not kept; the log says so | `submission/round2_drive/raw_capture/` |
| Narrated video, 3:00–5:00, own voice, covering approach and walkthrough of all rooms | Done: `walkthrough_video_TM-AFF7A2B2207.mp4`, 4:08, narrated by the team, uploaded to `video/` | `submission/round2_video/` (narration script, subtitles, voice-over recorder; the MP4s are git-ignored) |

## Other requirements

| Requirement | Status | Notes |
|---|---|---|
| Hosted web app (no localhost, ngrok or Colab) | Done | https://stardust-ns.vercel.app (Vercel). No `web_app/` folder needed. |
| GitHub repo **public**, `GITHUB_REPO` pointing to the Round 2 branch | Branch done; **repo still private** | `round2` = `main`; app code at `435e014`. The team switches visibility to public. |
| README with setup steps, a dependency file, sample data in a test folder, credits, no API keys | Done | `README.md`, `package.json`, `requirements.txt`, `test/sample_data/synthetic_room.ply`, `references.md`; secret scan found nothing |
| Own space only; no public datasets, pre-trained scenes or AI-generated models | Done | Declared on abstract page 1 |
| **Complete rooms (multiple rooms/floors), not single objects** | Done: 2 rooms, 1 floor | Room 1 (under-construction 4-seater room, run `room3`) and Room 2 (furnished 2-seater hostel room, run `room2`), each its own space in the library with POIs, search and navigation. No corridor video. |
| Abstract, code, video and demo show the same implementation | Done | Abstract page 5 names commit `435e014`, the one the live site and the video run |
| Only tools that allow commercial use, all credited | Done | `references.md`. Vercel Hobby is non-commercial hosting; this is disclosed. |

## Before submitting

- [ ] Repository switched to public; the `round2` link opens in an incognito window
- [x] Drive folder and **every file in it** shared as "Anyone with the link can view"
- [ ] Every link in `links.txt` opened in an incognito window
- [ ] Drive folder link submitted on the Techfest portal
