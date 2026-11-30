# Walkthrough video: narration script (4:07)

`walkthrough_captions_no_voice.mp4` has no sound. Record the narration in your own voice (no AI or text-to-speech voice).

**Easiest way:** open `record_voiceover.html` in Chrome or Edge with headphones on. Under the video a subtitle bar lights up every word at the moment to say it, and the teleprompter on the right does the same. Click **Practice** to rehearse, then **Record**, speak along, and **Save**. Send the saved file to Claude to be mixed into `walkthrough_video_TM-AFF7A2B2207.mp4`.

33 lines, 468 words, about 113 words per minute on average.

| Time | Section | Say |
|---|---|---|
| 0:00–0:08 | Title | We are Team StarDust. We turn one phone video of a room into a 3D space you can walk through. |
| 0:09–0:21 | Capture SOP | First, capture. Each room is filmed on a phone by a fixed procedure: main lens, exposure and focus locked, slow loops along the walls, and a pause at each corner. |
| 0:22–0:31 | Raw video · Room 2 | This is the raw Room 2 video at ten times speed: slow loops past the clothes, the desks, both beds and the window. |
| 0:32–0:41 | Raw video · Room 1 | Room 1, the empty room, was filmed at night, with a low pass for the floor and a high pass for the ceiling. |
| 0:42–0:49 | Capture log | Both videos are kept unedited, named by room and floor, and logged in a CSV file. |
| 0:50–1:04 | Pipeline | Our scripts keep the sharpest frames. COLMAP finds the camera poses, nerfstudio trains the Gaussian splats, and our code levels the floor, sets the scale and builds a floor grid. |
| 1:04–1:14 | Results | Over 99 percent of the frames got a camera pose. Room 2 is 1.3 million Gaussians, Room 1 about 400 thousand. |
| 1:16–1:25 | Old vs new | Same video, sharper settings: pose refinement, exposure correction and anti-aliasing removed the colour blotches on the left. |
| 1:25–1:34 | Tools | Every tool we use is open source and allows commercial use: COLMAP, nerfstudio, gsplat, three.js and Spark. |
| 1:36–1:48 | Own contribution | What we wrote ourselves: the capture procedure, quality gate, training launcher, calibration, the walkable floor grid, A-star routing, labels, search, and the whole web viewer, with 62 tests. |
| 1:49–1:52 | Final model | Now the final model, live on the web. |
| 1:53–2:00 | Live site | This is our live site, stardust-ns dot vercel dot app. The front page shows both rooms. |
| 2:04–2:07 | Live site | I open Room 1 and step inside. |
| 2:09–2:14 | Room 1 walk | I walk with W A S D and look around with the mouse. |
| 2:15–2:20 | Room 1 walk | The minimap in the corner shows where I am and which way I face. |
| 2:24–2:29 | Room 1 walk | Labels mark the wardrobe, the windows and the tube light. |
| 2:30–2:36 | Rooms menu | From the Rooms menu, I switch to Room 2 without reloading the page. |
| 2:38–2:41 | Rooms menu | Room 2 is a furnished two-seater hostel room. |
| 2:42–2:51 | Room 2 walk | Same controls here. It is a tight space between two beds, with a desk under the window and clothes on the walls. |
| 2:56–3:00 | Place labels | Every place is a label anchored on the real object. |
| 3:03–3:07 | Place labels | When I aim the crosshair at one, it is named, |
| 3:08–3:17 | Place labels | and a click opens a card with its name, category, description and walking distance. Here the window, and here the grey bed. |
| 3:18–3:20 | Search | Search works in plain words. |
| 3:20–3:22 | Search | Hoodie finds the jacket hooks, |
| 3:23–3:25 | Search | exit finds the door, |
| 3:26–3:28 | Search | almirah finds the wardrobe. |
| 3:29–3:31 | Search | Fan finds the window desk. |
| 3:32–3:33 | Search | Enter plans a route. |
| 3:35–3:42 | Obstacle-avoiding path | The route is A-star on a floor grid built from the splats, so it goes around the bed. |
| 3:43–3:45 | Obstacle-avoiding path | Step off, it replans. |
| 3:45–3:50 | Obstacle-avoiding path | Furniture is solid: I stop at the bed and slide along it. |
| 3:50–3:53 | Obstacle-avoiding path | Press T, and it walks me there. |
| 3:54–4:05 | Close | Everything in this video is in the round2 branch of our GitHub repository, with 62 passing tests. Thank you from Team StarDust. |
