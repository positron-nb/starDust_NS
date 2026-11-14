# Round 2 release checklist (deadline 30 Nov 2026)

Scope from the brief: POI labelling, spatial search with a transition to the POI, and active
desktop path planning that stays on the floor and avoids walls and furniture.

| Requirement / deliverable | Status | Evidence / location |
|---|---|---|
| POI labelling: click a zone to reveal its name | Done, verified locally | 9 POIs in `public/models/room2.pois.json`. Labels, click and crosshair picking, detail card (`app/guide.js`). |
| Spatial search that takes you to the POI | Done, verified locally | `/` search with ranked results. Enter turns the view to the place and plans a route. `J` glides along the floor route. |
| Path planning on the floor around walls and furniture | Done, verified locally | `scripts/build_navgrid.py` grid; A* with no corner cutting, wall-comfort cost and smoothing (`app/nav.js`). Figure: `docs/img/room2_navigation_map.jpg`. |
| Game-like movement | Done, verified locally | Grid collision with sliding, auto-walk (`T`), replanning every 0.3 s |
| Tests and CI | Passing | JS and Python suites via `npm test`. All 72 POI-to-POI routes on the published room arrive with clear segments. CI also checks the nav files are in the build. |
| Documentation | Ready | `docs/round2_navigation.md`, README "Round 2 at a glance" |
| Repository branch with the POI and navigation work | Done (access pending) | `round2` branch on GitHub (https://github.com/positron-nb/starDust_NS/tree/round2), also merged into `main`. The repository is private by the team's choice, so judges need access (public visibility or invited reviewers) before the link in the submission will open. |
| Live web app link | Done, verified on production | https://stardust-ns.vercel.app/ serves the same JS bundle hash as the tested build. Checked 14 Nov: guide loads 9 POIs and the 77x73 grid, no console errors; search → glide → "You have arrived" on the live site, every sampled position on the floor grid. |
| Demo video (3–5 min) | To record | Storyboard: `submission/round2_demo_storyboard.md` |
| Frame rate with the guide active, phones | Not measured | Desktop is the target platform. No FPS claim is made. |
