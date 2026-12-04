/*
Camera modes: chase (behind the boat), orbit (free look around the boat), and helm
(first person at the tiller, moving with the boat). Dragging the chase or orbit camera down past
the waterline takes it under the water to look at the hull, keel and rudder from below.
Edit this file to change camera feel, distances, or add a camera mode.
*/

import * as THREE from "three";
import { clamp, wrapPi } from "./sim/math";

export type CameraMode = "chase" | "orbit" | "helm";
export const CAMERA_MODES: CameraMode[] = ["chase", "orbit", "helm"];

export class CameraRig {
  mode: CameraMode = "chase";
  private yaw = 0.35; // chase/orbit: offset around the boat; helm: look direction
  private pitch = 0.22;
  private distance = 19;
  private helmYaw = 0;
  private helmPitch = -0.08;
  private followHeading = 0;
  private target = new THREE.Vector3();
  private tmp = new THREE.Vector3();

  constructor(public camera: THREE.PerspectiveCamera) {}

  cycle() {
    this.mode = CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length];
  }

  handleInput(dragX: number, dragY: number, wheel: number) {
    if (this.mode === "helm") {
      this.helmYaw = clamp(this.helmYaw - dragX * 0.004, -Math.PI * 0.95, Math.PI * 0.95);
      this.helmPitch = clamp(this.helmPitch - dragY * 0.004, -1.2, 1.3);
      this.camera.fov = clamp(this.camera.fov + wheel * 0.03, 30, 85);
      this.camera.updateProjectionMatrix();
      return;
    }
    // Chase and orbit: horizontal drag is inverted (drag right = view swings left around the boat),
    // vertical drag is not (drag down = camera rises and looks down on the boat; drag up far enough
    // and it dives under the water).
    this.yaw += dragX * 0.005;
    this.pitch = clamp(this.pitch + dragY * 0.004, -0.75, 1.45);
    this.distance = clamp(this.distance * Math.exp(wheel * 0.0012), 6, 140);
    if (this.camera.fov !== 55) {
      this.camera.fov = 55;
      this.camera.updateProjectionMatrix();
    }
  }

  update(dt: number, boat: THREE.Object3D, heading: number, helmLocal: THREE.Vector3, waterHeight: (x: number, z: number) => number) {
    const cam = this.camera;
    if (this.mode === "helm") {
      cam.position.copy(helmLocal).applyMatrix4(boat.matrixWorld);
      // Look relative to the boat, but keep only part of the boat's roll so the horizon is readable.
      const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.helmPitch, this.helmYaw, 0, "YXZ"));
      const boatQ = boat.getWorldQuaternion(new THREE.Quaternion());
      const level = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -heading, 0));
      cam.quaternion.copy(level).slerp(boatQ, 0.55).multiply(look);
      return;
    }
    // Chase follows the heading smoothly; orbit keeps a fixed world direction.
    const k = 1 - Math.exp(-dt * 1.6);
    this.followHeading += wrapPi(heading - this.followHeading) * k;
    const baseYaw = this.mode === "chase" ? this.followHeading : 0;
    const yaw = baseYaw + this.yaw;
    // Under the water look at the hull and keel instead of the cockpit.
    const below = this.pitch < -0.08;
    this.target.set(boat.position.x, boat.position.y + (below ? -0.9 : 2.6), boat.position.z);
    // Behind the boat = opposite of forward (sin h, -cos h).
    const horiz = Math.cos(this.pitch) * this.distance;
    this.tmp.set(-Math.sin(yaw) * horiz, Math.sin(this.pitch) * this.distance, Math.cos(yaw) * horiz);
    const desired = this.target.clone().add(this.tmp);
    const water = waterHeight(desired.x, desired.z);
    // Keep the camera clearly above or clearly below the surface, never cut in half by it.
    if (below) desired.y = Math.min(desired.y, water - 1.2);
    else if (desired.y < water + 0.8) desired.y = water + 0.8;
    cam.position.lerp(desired, 1 - Math.exp(-dt * 10));
    cam.lookAt(this.target);
  }
}
