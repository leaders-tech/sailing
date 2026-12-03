/*
Makes a thin material (sailcloth) glow a little when the sun shines through it from behind,
like a real sail seen against the light. Cheap: one extra line in the three.js shader.
Edit this file to change how much light passes through. Call it on any thin cloth material.
*/

import type * as THREE from "three";

export function makeTranslucent(material: THREE.Material, amount = 0.35) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `#if NUM_DIR_LIGHTS > 0
        // Sun on the far side of the cloth: some of it passes through, tinted by the cloth colour.
        outgoingLight += diffuseColor.rgb * directionalLights[ 0 ].color * max( 0.0, -dot( normal, directionalLights[ 0 ].direction ) ) * ${amount.toFixed(3)};
      #endif
      #include <opaque_fragment>`,
    );
  };
  material.customProgramCacheKey = () => `translucent-${amount}`;
}
