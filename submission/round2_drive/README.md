# Round 2 Drive folder: what goes where

The organisers' sample (`T0000_TeamExample`) fixes the folder layout and file names. Build
the Drive folder like this, replacing `<TeamID>` with our team ID:

```
<TeamID>_StarDust/
├── links.txt                      ← from this folder, with the four Drive links filled in
├── Abstract_<TeamID>.pdf          ← 5 pages max, built from submission/round2_abstract/
├── video/
│   └── walkthrough_video_<TeamID>.mp4   ← 3:00–5:00, narrated in our own voice
└── raw_capture/
    ├── README.txt                 ← from raw_capture/ here
    ├── capture_log.csv            ← from raw_capture/ here, one row per file
    ├── R01_<floor>_Room1.mp4      ← Downloads/20261129_205151.mp4 (4-seater), unedited, only renamed
    └── R02_<floor>_Room2.mp4      ← capture/room2.mp4 (2-seater), unedited, only renamed
```

There is no `web_app/` folder because the app is hosted at https://stardust-ns.vercel.app.
The sample only asks for that folder from teams that cannot host.

## links.txt rules

- Exactly the six keys in `links.txt`, in `KEY=URL` form, with nothing else in the file.
- Links anywhere else (portal text box, video description, other files) are not reviewed.
- `DRIVE_FOLDER` is the folder above. `RAW_CAPTURE_FOLDER` is its `raw_capture/` subfolder.
  `ABSTRACT_PDF` and `WALKTHROUGH_VIDEO` are file links (`/file/d/<id>/view`).

## Before submitting

1. Make the GitHub repository public (Settings → General → Danger Zone → Change visibility).
   The team does this; the rules require a public repo.
2. Share the Drive folder **and every file in it** as "Anyone with the link can view".
3. Open every link in `links.txt` in an incognito window and check that it opens.
4. Submit the Drive folder link on the Techfest portal before the deadline.
