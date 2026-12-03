/*
Sky, sun, and lighting. Renders the sky into a cube map once, which the ocean uses for
reflections and the boat uses for image-based lighting.
Edit this file to change the time of day, sun colour, or sky look.
*/

import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";

export class Environment {
  sky: Sky;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  sunDir = new THREE.Vector3();
  cubeTarget: THREE.WebGLCubeRenderTarget;
  horizon = new THREE.Color();
  envMap: THREE.Texture | null = null;
  private pmrem: THREE.PMREMGenerator;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.sky = new Sky();
    this.sky.scale.setScalar(20000);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 3.2;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.86;
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -9;
    sc.right = 9;
    sc.top = 12;
    sc.bottom = -9;
    sc.near = 1;
    sc.far = 80;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3; // soft shadow edges
    scene.add(this.sun, this.sun.target);

    // Sky light from above, blue-green light bounced off the sea from below.
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x2a4f5e, 0.3);
    scene.add(this.hemi);

    this.cubeTarget = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  /** Sets the sun position and re-renders the sky cube map. */
  setSun(renderer: THREE.WebGLRenderer, scene: THREE.Scene, elevationDeg: number, azimuthDeg: number) {
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);

    const skyScene = new THREE.Scene();
    const skyClone = new Sky();
    skyClone.scale.setScalar(1000);
    skyClone.material.uniforms.turbidity.value = this.sky.material.uniforms.turbidity.value;
    skyClone.material.uniforms.rayleigh.value = this.sky.material.uniforms.rayleigh.value;
    skyClone.material.uniforms.mieCoefficient.value = this.sky.material.uniforms.mieCoefficient.value;
    skyClone.material.uniforms.mieDirectionalG.value = this.sky.material.uniforms.mieDirectionalG.value;
    skyClone.material.uniforms.sunPosition.value.copy(this.sunDir);
    skyScene.add(skyClone);
    // The lower half of the reflection world is the sea, not more sky: dark blue-green, lighter
    // toward the horizon. Without it hull sides and sail undersides reflect a bright sky and look flat.
    const seaGeo = new THREE.SphereGeometry(900, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    const seaColors: number[] = [];
    const deep = new THREE.Color(0x06202d);
    const nearHorizon = new THREE.Color(0x3d6274);
    const sp = seaGeo.getAttribute("position");
    for (let i = 0; i < sp.count; i++) {
      const down = THREE.MathUtils.clamp(-sp.getY(i) / 900, 0, 1);
      const c = nearHorizon.clone().lerp(deep, Math.pow(down, 0.35));
      seaColors.push(c.r, c.g, c.b);
    }
    seaGeo.setAttribute("color", new THREE.Float32BufferAttribute(seaColors, 3));
    const seaMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
    skyScene.add(new THREE.Mesh(seaGeo, seaMat));
    const cubeCamera = new THREE.CubeCamera(1, 5000, this.cubeTarget);
    cubeCamera.update(renderer, skyScene);

    this.envMap?.dispose();
    this.envMap = this.pmrem.fromScene(skyScene, 0.02).texture;
    scene.environment = this.envMap;
    scene.environmentIntensity = 0.55;
    skyClone.geometry.dispose();
    skyClone.material.dispose();
    seaGeo.dispose();
    seaMat.dispose();

    // Horizon haze colour: average of the sky just above the horizon, away from the sun.
    const elev = elevationDeg / 90;
    this.horizon.setRGB(0.55 + elev * 0.1, 0.66 + elev * 0.08, 0.78).multiplyScalar(0.55 + elev * 0.5);
    this.sun.color.setHSL(0.09, 0.6, THREE.MathUtils.clamp(0.55 + elev * 0.6, 0.5, 0.95));
    this.sun.intensity = 1.8 + elev * 3.0;
  }

  /** Keeps the shadow camera centred on the boat. */
  follow(x: number, y: number, z: number) {
    this.sun.position.set(x + this.sunDir.x * 40, y + this.sunDir.y * 40, z + this.sunDir.z * 40);
    this.sun.target.position.set(x, y, z);
  }

  dispose() {
    this.cubeTarget.dispose();
    this.envMap?.dispose();
    this.pmrem.dispose();
  }
}
