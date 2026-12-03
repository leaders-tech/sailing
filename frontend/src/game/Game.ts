/*
The game: owns the renderer, scene, physics loop, controls, effects, and camera, and sends
telemetry to the React HUD several times per second.
Edit this file to change key bindings, game rules, or how systems are wired together.
*/

import * as THREE from "three";
import { CameraRig, type CameraMode } from "./cameraRig";
import { Input } from "./input";
import { Environment } from "./render/environment";
import { FoamField } from "./render/foam";
import { MarkBuoys } from "./render/marks";
import { Ocean } from "./render/ocean";
import { Spray } from "./render/spray";
import { YachtModel } from "./render/yachtModel";
import { apparentWind, createBoatState, idealSheet, stepBoat, vmgToWind, type BoatControls, type SailForces, type SailState } from "./sim/boat";
import { Course, windwardLeewardCourse } from "./sim/course";
import { approach, clamp, DEG, KNOT, wrap360, wrapPi } from "./sim/math";
import { seaStateForWind, WaveSet } from "./sim/waves";
import { WindField } from "./sim/wind";
import { FIRST_25 } from "./sim/yachts";

export interface Telemetry {
  speedKn: number;
  headingDeg: number;
  cogDeg: number;
  twsKn: number;
  twdDeg: number;
  twaDeg: number;
  awsKn: number;
  awaDeg: number;
  vmgKn: number;
  heelDeg: number;
  leewayDeg: number;
  rudderDeg: number;
  mainSheet: number;
  jibSheet: number;
  mainState: SailState;
  jibState: SailState;
  mainAoaDeg: number;
  jibAoaDeg: number;
  autoTrim: boolean;
  motorOn: boolean;
  throttle: number;
  camera: CameraMode;
  paused: boolean;
  course: { nextName: string; distance: number; bearingDeg: number; elapsed: number; finished: boolean; started: boolean; index: number; total: number };
  hint: string;
  fps: number;
}

const PHYSICS_DT = 1 / 120;
const START = { x: 0, z: 140 };

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rig: CameraRig;
  private input: Input;
  private env: Environment;
  private ocean: Ocean;
  private foam: FoamField;
  private spray: Spray;
  private yacht: YachtModel;
  private buoys: MarkBuoys;
  private wind = new WindField(0, 12, 7);
  private waves: WaveSet;
  private course: Course;
  private spec = FIRST_25;
  private boat = createBoatState(START.x, START.z, 40 * DEG);
  private controls: BoatControls = { rudder: 0, mainSheet: 0.35, jibSheet: 0.35, throttle: 0, motorOn: false };
  private forces: SailForces | null = null;
  private autoTrim = true;
  private paused = false;
  private time = 0;
  private accumulator = 0;
  private lastFrame = performance.now();
  private telemetryTimer = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 60;
  private windNow = { fromDir: 0, speed: 0 };
  // Boat motion on the waves (visual): heave, pitch, roll springs.
  private heave = 0;
  private heaveVel = 0;
  private pitch = 0;
  private pitchVel = 0;
  private waveRoll = 0;
  private waveRollVel = 0;
  private lastBowImmersion = 0;
  private targetSeaState: number;
  private container: HTMLElement;
  private resizeObserver: ResizeObserver;
  private onTelemetry: (t: Telemetry) => void;
  private helmLocal = new THREE.Vector3();
  private tmpV = new THREE.Vector3();

  constructor(container: HTMLElement, onTelemetry: (t: Telemetry) => void) {
    this.container = container;
    this.onTelemetry = onTelemetry;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.55;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 30000);
    this.rig = new CameraRig(this.camera);
    this.input = new Input(this.renderer.domElement);

    this.env = new Environment(this.renderer, this.scene);
    this.env.setSun(this.renderer, this.scene, 24, 200);

    const seaState = seaStateForWind(this.wind.baseSpeed);
    this.targetSeaState = seaState;
    this.waves = new WaveSet(this.wind.baseDir, seaState);
    this.foam = new FoamField();
    this.ocean = new Ocean(this.waves, this.env.cubeTarget.texture, this.foam.texture);
    this.ocean.material.uniforms.uSunDir.value.copy(this.env.sunDir);
    this.ocean.material.uniforms.uHorizon.value.copy(this.env.horizon);
    this.scene.add(this.ocean.mesh);

    this.yacht = new YachtModel(this.spec);
    this.scene.add(this.yacht.group);
    this.spray = new Spray();
    this.scene.add(this.spray.points);

    this.course = new Course(windwardLeewardCourse(START.x, START.z - 40, this.wind.baseDir));
    this.buoys = new MarkBuoys(this.course.marks);
    this.scene.add(this.buoys.group);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.syncWindUniforms();
    this.renderer.setAnimationLoop(() => this.frame());
    // Dev only: lets browser checks move the camera or read the boat from the console.
    if (import.meta.env.DEV) (window as unknown as { __windward?: Game }).__windward = this;
  }

  // ---- Actions the HUD can call ----

  toggleAutoTrim() {
    this.autoTrim = !this.autoTrim;
  }

  togglePause() {
    this.paused = !this.paused;
  }

  cycleCamera() {
    this.rig.cycle();
  }

  toggleMotor() {
    this.controls.motorOn = !this.controls.motorOn;
    if (!this.controls.motorOn) this.controls.throttle = 0;
  }

  /** Rotate the wind by `deltaDeg` and/or change its speed by `deltaKn`. */
  changeWind(deltaDeg: number, deltaKn: number) {
    this.wind.baseDir = wrapPi(this.wind.baseDir + deltaDeg * DEG);
    this.wind.baseSpeed = clamp(this.wind.baseSpeed + deltaKn * KNOT, 2 * KNOT, 30 * KNOT);
    this.targetSeaState = seaStateForWind(this.wind.baseSpeed);
    this.syncWindUniforms();
  }

  resetCourse() {
    this.course = new Course(windwardLeewardCourse(this.boat.x, this.boat.z - 40, this.wind.baseDir));
    this.scene.remove(this.buoys.group);
    this.buoys.dispose();
    this.buoys = new MarkBuoys(this.course.marks);
    this.scene.add(this.buoys.group);
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.input.dispose();
    this.foam.dispose();
    this.spray.dispose();
    this.yacht.dispose();
    this.buoys.dispose();
    this.env.dispose();
    this.ocean.mesh.geometry.dispose();
    this.ocean.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- Internals ----

  private resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private syncWindUniforms() {
    const travel = this.wind.baseDir + Math.PI;
    this.ocean.material.uniforms.uWindDir.value.set(Math.sin(travel), -Math.cos(travel));
  }

  private waterHeight = (x: number, z: number) => this.waves.heightAt(x, z, this.time);

  private handleKeys(dt: number) {
    const inp = this.input;
    const c = this.controls;
    if (inp.wasPressed("KeyP") || inp.wasPressed("Escape")) this.togglePause();
    if (inp.wasPressed("KeyC")) this.cycleCamera();
    if (inp.wasPressed("KeyT")) this.toggleAutoTrim();
    if (inp.wasPressed("KeyM")) this.toggleMotor();
    if (inp.wasPressed("BracketLeft")) this.changeWind(-10, 0);
    if (inp.wasPressed("BracketRight")) this.changeWind(10, 0);
    if (inp.wasPressed("Minus")) this.changeWind(0, -2);
    if (inp.wasPressed("Equal")) this.changeWind(0, 2);
    if (inp.wasPressed("KeyR") && inp.isDown("ShiftLeft", "ShiftRight")) this.resetCourse();
    if (this.paused) return;

    // Tiller: hold to turn, release and it slowly centres. Shift = fine control.
    const fine = inp.isDown("ShiftLeft", "ShiftRight") ? 0.35 : 1;
    const turnRate = 0.9 * fine;
    const maxRudder = 35 * DEG;
    if (inp.isDown("KeyA", "ArrowLeft")) c.rudder = Math.max(-maxRudder, c.rudder - turnRate * dt);
    else if (inp.isDown("KeyD", "ArrowRight")) c.rudder = Math.min(maxRudder, c.rudder + turnRate * dt);
    else c.rudder = approach(c.rudder, 0, 0.5 * dt);
    if (inp.isDown("Space")) c.rudder = approach(c.rudder, 0, 3 * dt);

    // Sheets. Touching a sheet turns auto-trim off for that moment.
    const sheetRate = 0.32 * fine;
    const trimMain = inp.isDown("KeyW") ? -1 : inp.isDown("KeyS") ? 1 : 0;
    const trimJib = inp.isDown("ArrowUp") ? -1 : inp.isDown("ArrowDown") ? 1 : 0;
    if ((trimMain || trimJib) && this.autoTrim) this.autoTrim = false;
    c.mainSheet = clamp(c.mainSheet + trimMain * sheetRate * dt, 0, 1);
    c.jibSheet = clamp(c.jibSheet + trimJib * sheetRate * dt, 0, 1);

    if (c.motorOn) {
      if (inp.isDown("KeyE")) c.throttle = clamp(c.throttle + 0.6 * dt, -1, 1);
      if (inp.isDown("KeyQ")) c.throttle = clamp(c.throttle - 0.6 * dt, -1, 1);
      if (inp.isDown("KeyX")) c.throttle = approach(c.throttle, 0, 2 * dt);
    }
  }

  private applyAutoTrim(dt: number) {
    if (!this.autoTrim) return;
    const aw = apparentWind(this.boat, this.windNow.fromDir, this.windNow.speed);
    const main = idealSheet(aw.awF, aw.awR, this.spec.main);
    const jib = idealSheet(aw.awF, aw.awR, this.spec.jib);
    // Ease the main a bit more when heeling too much, like a real crew would.
    const depower = clamp((Math.abs(this.boat.heel) - 22 * DEG) / (15 * DEG), 0, 1) * 0.35;
    this.controls.mainSheet = approach(this.controls.mainSheet, clamp(main + depower, 0, 1), 0.6 * dt);
    this.controls.jibSheet = approach(this.controls.jibSheet, jib, 0.6 * dt);
  }

  private frame() {
    const now = performance.now();
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime > 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    this.handleKeys(dt);
    this.rig.handleInput(this.input.dragX, this.input.dragY, this.input.wheel);

    if (!this.paused) this.simulate(dt);
    this.updateVisuals(this.paused ? 0 : dt);

    this.telemetryTimer -= dt;
    if (this.telemetryTimer <= 0) {
      this.telemetryTimer = 0.1;
      this.onTelemetry(this.telemetry());
    }
    this.input.endFrame();
  }

  private simulate(dt: number) {
    this.time += dt;
    const b = this.boat;

    // Sea state follows the wind slowly.
    if (Math.abs(this.waves.seaState - this.targetSeaState) > 0.01) {
      this.waves.setSeaState(approach(this.waves.seaState, this.targetSeaState, dt * 0.05));
      this.ocean.setWaves(this.waves);
    }

    this.windNow = this.wind.sample(b.x, b.z, this.time);
    this.applyAutoTrim(dt);

    // Surfing: the slope of the water along the boat pushes it forward or back.
    const fx = Math.sin(b.heading);
    const fz = -Math.cos(b.heading);
    const hBow = this.waterHeight(b.x + fx * 3, b.z + fz * 3);
    const hStern = this.waterHeight(b.x - fx * 3, b.z - fz * 3);
    const waveForce = ((hStern - hBow) / 6) * this.spec.mass * 9.81 * 0.55;

    this.accumulator += dt;
    while (this.accumulator >= PHYSICS_DT) {
      this.forces = stepBoat(this.spec, b, this.controls, this.windNow.fromDir, this.windNow.speed, PHYSICS_DT, { waveForce });
      this.accumulator -= PHYSICS_DT;
    }

    const passed = this.course.update(b.x, b.z, dt, Math.abs(b.u) > 0.5);
    void passed;
  }

  private updateVisuals(dt: number) {
    const b = this.boat;
    const t = this.time;
    const fx = Math.sin(b.heading);
    const fz = -Math.cos(b.heading);
    const rx = Math.cos(b.heading);
    const rz = Math.sin(b.heading);

    // Float the hull on the waves with springs, so it has weight instead of sticking to the surface.
    const L = 2.9;
    const W = 1.0;
    const hBow = this.waterHeight(b.x + fx * L, b.z + fz * L);
    const hStern = this.waterHeight(b.x - fx * L, b.z - fz * L);
    const hPort = this.waterHeight(b.x - rx * W, b.z - rz * W);
    const hStbd = this.waterHeight(b.x + rx * W, b.z + rz * W);
    const heaveTarget = (hBow + hStern + hPort + hStbd) / 4 - 0.02;
    const pitchTarget = Math.atan2(hBow - hStern, 2 * L) * 0.85;
    const rollTarget = Math.atan2(hPort - hStbd, 2 * W) * 0.5;
    if (dt > 0) {
      const spring = (x: number, v: number, target: number, w: number, zeta: number) => {
        const a = (target - x) * w * w - 2 * zeta * w * v;
        v += a * dt;
        return [x + v * dt, v] as const;
      };
      [this.heave, this.heaveVel] = spring(this.heave, this.heaveVel, heaveTarget, 3.2, 0.55);
      [this.pitch, this.pitchVel] = spring(this.pitch, this.pitchVel, pitchTarget, 3.0, 0.5);
      [this.waveRoll, this.waveRollVel] = spring(this.waveRoll, this.waveRollVel, rollTarget, 2.4, 0.4);
    }

    const g = this.yacht.group;
    g.position.set(b.x, this.heave, b.z);
    g.rotation.set(this.pitch, -b.heading, -(b.heel + this.waveRoll), "YXZ");
    g.updateMatrixWorld(true);

    if (this.forces) {
      this.yacht.update({
        main: this.forces.main,
        jib: this.forces.jib,
        mainSheet: this.controls.mainSheet,
        jibSheet: this.controls.jibSheet,
        rudder: this.controls.rudder,
        apparentAngle: this.forces.apparent.angle,
        time: t,
        dt,
      });
    }

    if (dt > 0) this.emitEffects(dt, hBow, fx, fz, rx, rz);
    this.spray.update(dt, this.waterHeight, (x, z) => this.foam.emit({ x, z, vx: 0, vz: 0, size: 0.7, strength: 0.9, maxLife: 0.25 }));
    this.foam.update(this.renderer, b.x, b.z, dt, t);
    this.ocean.material.uniforms.uFoam.value = this.foam.texture;
    this.foam.originUniform(this.ocean.material.uniforms.uFoamOrigin.value);

    this.buoys.update(t, this.course.nextIndex, this.waterHeight);
    this.env.follow(b.x, 0, b.z);
    this.rig.update(dt || 1 / 60, g, b.heading, this.yacht.helmPosition(this.helmLocal), this.waterHeight);
    this.ocean.update(t, this.camera);
    this.env.sky.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  private emitEffects(dt: number, hBow: number, fx: number, fz: number, rx: number, rz: number) {
    const b = this.boat;
    const speed = Math.max(0, b.u);
    const rnd = () => Math.random() - 0.5;
    // Emission is per frame, so scale by frame time to look the same at any frame rate.
    const s = (speed / 3) * dt * 60;

    if (speed > 0.25) {
      // Turbulent wake behind the transom and rudder.
      for (let i = 0; i < 3; i++) {
        const lat = rnd() * 1.1;
        this.foam.emit({
          x: b.x - fx * 3.7 + rx * lat,
          z: b.z - fz * 3.7 + rz * lat,
          vx: rnd() * 0.6 - fx * speed * 0.15,
          vz: rnd() * 0.6 - fz * speed * 0.15,
          size: 0.9 + speed * 0.15,
          strength: 0.16 * s,
          maxLife: 0.5,
        });
      }
      // Bow waves: blobs pushed outward make the diverging V (Kelvin) arms.
      for (const side of [-1, 1]) {
        this.foam.emit({
          x: b.x + fx * 2.4 + rx * side * 1.0,
          z: b.z + fz * 2.4 + rz * side * 1.0,
          vx: rx * side * speed * 0.36 + rnd() * 0.2,
          vz: rz * side * speed * 0.36 + rnd() * 0.2,
          size: 0.55,
          strength: 0.1 * s * (speed / 3),
          maxLife: 6,
        });
        // Wash along the hull sides.
        const along = rnd() * 4;
        this.foam.emit({
          x: b.x + fx * along + rx * side * 1.3,
          z: b.z + fz * along + rz * side * 1.3,
          vx: rx * side * 0.6,
          vz: rz * side * 0.6,
          size: 0.8,
          strength: 0.12 * s * (speed / 3),
          maxLife: 0.8,
        });
      }
    }

    // Spray from the bow: steady when fast, a burst when the bow slams into a wave.
    const g = this.yacht.group;
    const bowLocal = this.tmpV.set(0, 0, -this.spec.loa / 2 + 0.3);
    const bowWorld = bowLocal.applyMatrix4(g.matrixWorld);
    const immersion = hBow - bowWorld.y;
    const slam = Math.max(0, (immersion - this.lastBowImmersion) / dt);
    this.lastBowImmersion = immersion;
    const rate = Math.max(0, (speed - 2.2) * 14) * clamp(immersion + 0.6, 0, 1.5) + Math.min(slam, 3) * speed * 25;
    let count = rate * dt;
    while (count > 0) {
      if (count < 1 && Math.random() > count) break;
      count -= 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      const out = 0.8 + speed * 0.35 + Math.random() * 1.2;
      const up = 0.8 + speed * 0.3 + slam * 1.2 + Math.random() * 1.5;
      this.spray.emit(
        bowWorld.x + rx * side * 0.35 - fx * Math.random() * 1.2,
        Math.max(bowWorld.y, hBow) + 0.05,
        bowWorld.z + rz * side * 0.35 - fz * Math.random() * 1.2,
        rx * side * out + fx * speed * 0.75,
        up,
        rz * side * out + fz * speed * 0.75,
        1.2 + Math.random() * 0.6,
        0.12 + Math.random() * 0.25,
      );
    }
  }

  private telemetry(): Telemetry {
    const b = this.boat;
    const f = this.forces;
    const aw = apparentWind(b, this.windNow.fromDir, this.windNow.speed);
    const twa = wrapPi(this.windNow.fromDir - b.heading);
    const vx = b.u * Math.sin(b.heading) + b.v * Math.cos(b.heading);
    const vz = -b.u * Math.cos(b.heading) + b.v * Math.sin(b.heading);
    const cs = this.course.status(b.x, b.z);
    const mainState = f?.main.state ?? "luffing";
    const jibState = f?.jib.state ?? "luffing";
    return {
      speedKn: Math.hypot(b.u, b.v) / KNOT,
      headingDeg: wrap360(b.heading / DEG),
      cogDeg: wrap360(Math.atan2(vx, -vz) / DEG),
      twsKn: this.windNow.speed / KNOT,
      twdDeg: wrap360(this.windNow.fromDir / DEG),
      twaDeg: twa / DEG,
      awsKn: aw.speed / KNOT,
      awaDeg: aw.angle / DEG,
      vmgKn: vmgToWind(b, this.windNow.fromDir) / KNOT,
      heelDeg: b.heel / DEG,
      leewayDeg: Math.atan2(b.v, Math.max(Math.abs(b.u), 0.3)) / DEG,
      rudderDeg: this.controls.rudder / DEG,
      mainSheet: this.controls.mainSheet,
      jibSheet: this.controls.jibSheet,
      mainState,
      jibState,
      mainAoaDeg: (f?.main.aoa ?? 0) / DEG,
      jibAoaDeg: (f?.jib.aoa ?? 0) / DEG,
      autoTrim: this.autoTrim,
      motorOn: this.controls.motorOn,
      throttle: this.controls.throttle,
      camera: this.rig.mode,
      paused: this.paused,
      course: {
        nextName: cs.nextName,
        distance: cs.distance,
        bearingDeg: wrap360(cs.bearing / DEG),
        elapsed: cs.elapsed,
        finished: cs.finished,
        started: cs.started,
        index: cs.nextIndex,
        total: cs.total,
      },
      hint: this.hint(twa, mainState, jibState),
      fps: this.fps,
    };
  }

  private hint(twa: number, main: SailState, jib: SailState): string {
    const b = this.boat;
    const speed = Math.hypot(b.u, b.v);
    if (this.controls.motorOn) return "Motor on: E / Q throttle, X to idle, M to stop the engine.";
    if (Math.abs(twa) < 32 * DEG && speed < 1.2) return "In irons: the bow points into the wind. Steer away with A / D until the sails fill.";
    if (Math.abs(b.heel) > 32 * DEG) return "Heeling hard: ease the mainsheet (S) or steer a little toward the wind.";
    if (this.autoTrim) return "Auto-trim is on. Steer with A / D. Press T to trim the sails yourself.";
    if (main === "luffing" || jib === "luffing")
      return `The ${main === "luffing" ? "mainsail" : "jib"} is flapping: trim in (${main === "luffing" ? "W" : "↑"}).`;
    if (main === "stalled" || jib === "stalled")
      return `The ${main === "stalled" ? "mainsail" : "jib"} is stalled: ease out (${main === "stalled" ? "S" : "↓"}) until it just stops flapping.`;
    return "Sails are drawing well. Ease until the edge starts to flap, then trim in a little.";
  }
}
