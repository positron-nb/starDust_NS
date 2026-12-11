// AR alignment and turn-by-turn directions: `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { alignFromPoses, arToModel, forwardOfYaw, modelToAr, modelToAr3, rotateAlignment } from "../../app/ar-math.js";
import { nextInstruction, routeDirections, routeSteps } from "../../app/nav.js";

const close = (a, b, eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} vs ${b}`));

test("alignment maps the standing pose onto the phone pose", () => {
  // The 3D view stands at (2, -1) looking along +x; the phone starts at (0.3, 0.4) looking along -z.
  const T = alignFromPoses([2, -1], [1, 0], [0.3, 0.4], [0, -1], -1.6);
  close(modelToAr(T, [2, -1]), [0.3, 0.4]);
  close(modelToAr(T, [3, -1]), [0.3, -0.6]);         // 1 m ahead in the model is 1 m ahead of the phone
  close(arToModel(T, modelToAr(T, [5.5, 7.25])), [5.5, 7.25]);
  close(modelToAr3(T, [2, -0.1, -1]), [0.3, 1.5, 0.4]); // heights are measured from the floor
});

test("a yaw turns into the direction the camera looks", () => {
  close(forwardOfYaw(0), [-0, -1]);
  close(forwardOfYaw(Math.PI / 2), [-1, -0]);           // yaw +90° looks along -x
});

test("fine-turning keeps the visitor's own spot fixed", () => {
  const T = alignFromPoses([0, 0], [0, -1], [1, 1], [0, -1]);
  const here = [1.5, 0.2];
  const before = arToModel(T, here);
  const turned = rotateAlignment(T, 0.2, here);
  close(arToModel(turned, here), before);
  assert.notDeepEqual(modelToAr(turned, [0, -5]), modelToAr(T, [0, -5]));
});

test("route steps name the turns in walking order", () => {
  // Walk north (-z) 3 m, turn right (east, +x) 2 m, then left (north) 1 m.
  const pts = [[0, 0], [0, -3], [2, -3], [2, -4]];
  const steps = routeSteps(pts);
  assert.deepEqual(steps.map((s) => s.turn), ["right", "left", "arrive"]);
  assert.deepEqual(steps.map((s) => s.at), [3, 5, 6]);
  assert.equal(nextInstruction(pts), "Turn right in 3.0 m");
  assert.equal(nextInstruction([[0, 0], [0, -2.5]], "Door"), "Straight on 2.5 m to Door");
  assert.equal(nextInstruction([[0, 0], [0, -0.3]], "Door"), "You have arrived: Door");
  assert.deepEqual(routeSteps([[0, 0], [0, -1], [0.2, -2]]).map((s) => s.turn), ["arrive"]); // an 11° bend is straight
});

test("directions list every step and name a nearby place at each turn", () => {
  const pts = [[0, 0], [0, -3], [2, -3], [2, -4]];
  const desk = { name: "Study desk", anchor: [-0.5, 0.7, -3.3] };
  const door = { name: "Door", anchor: [2, 1, -4.2] };
  const dirs = routeDirections(pts, { pois: [desk, door], goal: door });
  assert.deepEqual(dirs.map((d) => d.text), ["Walk straight", "Turn right near Study desk", "Turn left", "Arrive at Door"]);
  assert.deepEqual(dirs.map((d) => d.at), [0, 3, 5, 6]);
  assert.deepEqual(dirs.map((d) => d.detail), ["then walk 3.0 m", "then walk 2.0 m", "then walk 1.0 m", ""]);
  assert.equal(nextInstruction(pts, "Door", [desk, door]), "Turn right near Study desk in 3.0 m");
  assert.deepEqual(routeDirections([[0, 0], [0, -0.2]], { goal: door }).map((d) => d.text), ["You have arrived: Door"]);
});
