// AR alignment: the phone's AR space (WebXR "local-floor", y up, floor at 0) and the model's
// world (metres after calibration, floor at manifest.floorY) differ by a turn about the vertical
// and a shift on the floor. One matched pose fixes both: where the visitor stands in the 3D view
// and which way it faces = where the phone is and which way it points when AR starts.

/** Heading angle of a floor vector [x, z]. */
const angle = (v) => Math.atan2(v[1], v[0]);

/** Floor direction a camera looks along for a viewer yaw (three.js: yaw 0 looks down -z). */
export const forwardOfYaw = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];

/**
 * Transform from model floor coordinates to AR floor coordinates.
 * modelPos/modelForward: where the 3D view stands and looks; arPos/arForward: same for the phone.
 */
export function alignFromPoses(modelPos, modelForward, arPos, arForward, floorY = 0) {
  const theta = angle(arForward) - angle(modelForward);
  return { theta, origin: [...modelPos], target: [...arPos], floorY };
}

/** Turn an alignment by `delta` radians about the point the visitor stands on now (AR coords). */
export function rotateAlignment(T, delta, pivotAr) {
  // Keep the model point under pivotAr fixed while the rest turns around it.
  const pivotModel = arToModel(T, pivotAr);
  const next = { ...T, theta: T.theta + delta };
  const moved = modelToAr(next, pivotModel);
  next.target = [T.target[0] + pivotAr[0] - moved[0], T.target[1] + pivotAr[1] - moved[1]];
  return next;
}

/** Model floor point [x, z] → AR floor point [x, z]. */
export function modelToAr(T, p) {
  const c = Math.cos(T.theta), s = Math.sin(T.theta);
  const dx = p[0] - T.origin[0], dz = p[1] - T.origin[1];
  return [T.target[0] + c * dx - s * dz, T.target[1] + s * dx + c * dz];
}

/** AR floor point [x, z] → model floor point [x, z]. */
export function arToModel(T, p) {
  const c = Math.cos(T.theta), s = Math.sin(T.theta);
  const dx = p[0] - T.target[0], dz = p[1] - T.target[1];
  return [T.origin[0] + c * dx + s * dz, T.origin[1] - s * dx + c * dz];
}

/** Model 3D point [x, y, z] → AR 3D point (height measured from the floor). */
export function modelToAr3(T, p) {
  const [x, z] = modelToAr(T, [p[0], p[2]]);
  return [x, p[1] - T.floorY, z];
}
