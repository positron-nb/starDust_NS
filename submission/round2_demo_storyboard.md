# Round 2 demo video: storyboard and recording guide (target 4:00, allowed 3–5 min)

The video must show the three Round 2 features: **spatial search**, **POI interaction** and
**obstacle-aware paths**. Every shot shows the real system on the public link. Label any sped-up
footage on screen as "×N speed".

## Recording setup

- **Browser.** Desktop Chrome or Edge, full screen (`F`), 1920×1080. Record with OBS Studio or
  Xbox Game Bar (`Win+Alt+R`) at 30 or 60 fps. Turn notifications off (Focus Assist).
- **Link.** Use the public viewer link with the address bar visible for the first shot.
  Hard-refresh once before recording so the newest version loads.
- **Pointer lock.** Click **Start walkthrough** inside the real browser, not an embedded preview,
  so mouse-look and the aiming crosshair work.
- **Optional HUD.** Press `I` to show FPS during the walking shots.
- **Narration.** Record it separately at about 140 words per minute, then lay it over the video.
- **Rehearse.** Practise the route once: door area → window desk (passes the foot of the green
  bed) → wardrobe.

## Shot list

| Time | Shot | On screen | Narration (draft) |
|---|---|---|---|
| 0:00–0:20 | 1. Hook | Public URL in the address bar; the room loads; press Start | "In Round 1 we turned one phone video into a photorealistic 3D room. In Round 2 the room knows what is inside it, and it can walk you there." |
| 0:20–0:55 | 2. POI labels and interaction | Labels on the beds, desks, door and wardrobe. Click **Study desk**: the card shows category, description, distance and walking time. Aim the crosshair at the **Window**: the aim label appears. | "Nine places are anchored on the real objects. Click one, or just aim at it, and you get its name, a description and how far it is to walk." |
| 0:55–1:45 | 3. Spatial search | Press `/`. Type `hoodie`: *Jacket hooks*. Type `exit`: *Door*. Type `almirah`: *Wardrobe*. Press Enter: the view turns smoothly towards the wardrobe and the arrows appear on the floor. Point at the floor map in the corner. | "Search is instant and forgiving. It matches names, categories and what is actually there, so 'hoodie' finds the jacket hooks, 'exit' finds the door and 'almirah' finds the wardrobe. Picking a result turns you towards the place and plans a route on the floor." |
| 1:45–2:50 | 4. Obstacle-aware path | Select **Window desk** and press `G`. The route bends around the foot of the green bed. Walk off the route on purpose: the route follows you (it replans every 0.3 s). Walk straight into the bed: you stop and slide along it. Press `T`: auto-walk follows the route and announces "You have arrived". | "The route never crosses furniture. It is A* on a walkable-floor grid we generate from the splats themselves, and it keeps to the middle of the walkway. If I wander off, it replans from where I stand. And walking is solid now: I can't walk through the bed, I slide along it like in a game." |
| 2:50–3:15 | 5. Glide transition | Select **Wardrobe** and press `J`. The camera glides along the floor route (eases in and out) and ends facing the wardrobe. | "For a quick move there is a glide: same floor route, smooth start and stop, never through an obstacle." |
| 3:15–3:45 | 6. How it works | `docs/img/room2_navigation_map.jpg` (top-down grid with routes). The `build_navgrid.py` command. One sentence on floater rejection. A terminal showing `npm test` passing. | "Splats have no surfaces, so we build a separate floor grid. Opaque splats at body height become obstacles, sparse floaters hanging in mid-air are rejected, and only floor connected to the entrance is kept. Every route is tested: every place is reachable from every other place." |
| 3:45–4:05 | 7. Repo and limits | GitHub `round2` branch, `docs/round2_navigation.md`, the Limitations section | "Everything is in the round2 branch with docs and tests. Limits: one floor, approximate metric scale, and places tagged by hand. Next: automatic object detection and multi-room tours." |

## Checklist before export

- [ ] Search, POI interaction and an obstacle-aware path are each clearly visible
- [ ] Public URL visible at least once
- [ ] Duration between 3:00 and 5:00
- [ ] No private information visible on screen
- [ ] Uploaded to Drive (and optionally YouTube unlisted), playback tested while logged out
