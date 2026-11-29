// Entry point. The exhibition (hero and gallery) and the pointer effects are small and run at
// once; the 3D viewer (three.js, Spark and the walkthrough) is a separate, much larger chunk that
// loads in parallel, so the front page never waits for WebGL code.
import { initPointerFx } from "./fx.js";
import "./gallery.js";

initPointerFx();
import("./main.js").catch((err) => console.error("[stardust] the 3D viewer could not be loaded:", err));
