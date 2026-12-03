export const MAX_SHADER_PORTALS = 6;

export const RIFT_COMPOSITE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const RIFT_COMPOSITE_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uColorTex;
uniform sampler2D uSplatDepth;
uniform vec2 uResolution;
uniform float uTime;

uniform mat4 uProjectionInverse;
uniform mat4 uCameraWorld;
uniform vec3 uCameraPos;

uniform int uPortalCount;
uniform vec4 uPortals[6];      // xyz = center, w = radius
uniform vec4 uPortalColors[6]; // rgb = linear color, w = unused
uniform vec4 uPortalQuats[6];

uniform vec4 uShockwave;       // xyz = origin, w = current radius
uniform float uShockwaveLife;  // 0..1 intensity
uniform float uInversionFlash; // 0..1 dimension-shift shock
uniform float uPanic;          // 0..1 physiological hunter proximity dread
uniform float uDamageFlash;    // 0..1 neural strike glitch

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 reconstructWorldPos(vec2 uv, float linearDepth) {
  vec2 ndc = uv * 2.0 - 1.0;
  vec4 viewRay = uProjectionInverse * vec4(ndc, 0.5, 1.0);
  vec3 viewDir = viewRay.xyz / max(abs(viewRay.w), 1e-6) * sign(viewRay.w);
  float scale = linearDepth / max(-viewDir.z, 1e-5);
  vec3 viewPos = viewDir * scale;
  return (uCameraWorld * vec4(viewPos, 1.0)).xyz;
}

void main() {
  vec2 uv = vUv;

  // Neural strike horizontal tear glitch when hit by an Intelligence
  if (uDamageFlash > 0.01) {
    float band = floor(uv.y * 28.0);
    float jitter = (hash21(vec2(band, floor(uTime * 40.0))) - 0.5) * 0.045 * uDamageFlash;
    uv.x = clamp(uv.x + jitter, 0.001, 0.999);
  }

  vec4 depthSample = texture2D(uSplatDepth, uv);
  bool hasSurface = depthSample.a > 0.001 && depthSample.r > 0.0 && depthSample.r < 5000.0;
  float linearDepth = hasSurface ? depthSample.r : 1000.0;

  vec2 radialDir = uv - 0.5;
  float radialDistSq = dot(radialDir, radialDir);
  float chromaShift =
    uInversionFlash * 0.013 +
    uDamageFlash * 0.018 +
    uPanic * radialDistSq * 0.01;

  vec3 baseColor;
  if (chromaShift > 0.0001) {
    float r = texture2D(uColorTex, uv + radialDir * chromaShift + vec2(chromaShift * 0.4, 0.0)).r;
    float g = texture2D(uColorTex, uv).g;
    float b = texture2D(uColorTex, uv - radialDir * chromaShift - vec2(chromaShift * 0.4, 0.0)).b;
    baseColor = vec3(r, g, b);
  } else {
    baseColor = texture2D(uColorTex, uv).rgb;
  }

  if (hasSurface) {
    vec3 worldPos = reconstructWorldPos(uv, linearDepth);

    // Smooth, soft ambient 3D light cast by nearby portals onto real cobblestones & walls
    // (No sharp depth-texel edge outlines so low-res Turbo depth never creates blocky pixels!)
    vec3 portalLight = vec3(0.0);
    for (int i = 0; i < 6; i++) {
      if (i >= uPortalCount) break;
      vec3 pCenter = uPortals[i].xyz;
      float pRadius = uPortals[i].w;
      if (pRadius < 0.05) continue;
      vec3 pColor = uPortalColors[i].rgb;

      float distToCenter = length(worldPos - pCenter);
      // Only illuminate exterior street surfaces outside the portal aperture
      float outsideMask = smoothstep(pRadius * 0.92, pRadius * 1.18, distToCenter);
      float distFromRim = max(distToCenter - pRadius, 0.0);
      float atten = 1.0 / (1.0 + distFromRim * distFromRim * 1.6);
      float rangeMask = 1.0 - smoothstep(0.0, pRadius * 2.4 + 2.5, distFromRim);
      portalLight += pColor * atten * rangeMask * outsideMask * 0.34;
    }

    baseColor += portalLight;

    // 3D Sonar Shockwave Ring
    if (uShockwaveLife > 0.001) {
      float distFromOrigin = length(worldPos - uShockwave.xyz);
      float delta = distFromOrigin - uShockwave.w;
      float leadCrest = exp(-abs(delta) * 5.2) * uShockwaveLife;
      float wake = smoothstep(-3.6, 0.0, delta) * (1.0 - smoothstep(0.0, 0.12, delta)) * uShockwaveLife;
      float elevLines = smoothstep(0.88, 0.98, abs(sin(worldPos.y * 15.7)));
      baseColor += vec3(0.45, 1.0, 0.92) * leadCrest * 1.15;
      baseColor += vec3(0.0, 0.92, 0.82) * wake * (0.18 + elevLines * 0.48);
    }
  }

  // Subtle film grain + panic vignette
  float grain = (hash21(uv * uResolution + fract(uTime * 60.0)) - 0.5) * (0.025 + uPanic * 0.075 + uDamageFlash * 0.2);
  baseColor += grain;

  float edgeMask = smoothstep(0.14, 0.54, radialDistSq);
  float heartPulse = 0.65 + 0.35 * sin(uTime * (6.0 + uPanic * 11.0));
  baseColor = mix(
    baseColor,
    vec3(0.75, 0.03, 0.12),
    edgeMask * (uPanic * 0.38 * heartPulse + uDamageFlash * 0.65)
  );

  if (uInversionFlash > 0.001) {
    baseColor = mix(baseColor, vec3(0.88, 0.97, 1.0), uInversionFlash * 0.42);
  }

  float vig = 1.0 - radialDistSq * (0.34 + uPanic * 0.3);
  baseColor *= clamp(vig, 0.48, 1.0);

  gl_FragColor = vec4(baseColor, 1.0);
}
`;

/**
 * Full-resolution smooth Event-Horizon Iris shader:
 * - Completely transparent center (`alpha = 0`) so the destination map inside is crystal-clear!
 * - Silky orbital filaments swirling around the circular silhouette + razor-thin white-hot inner lip.
 */
export const PORTAL_RIM_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewNormal;
varying float vLinearDepth;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewNormal = normalize(normalMatrix * normal);
  vec4 mvPos = viewMatrix * worldPos;
  vLinearDepth = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

export const PORTAL_RIM_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uSplatDepth;
uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uCameraPos;
uniform float uActivePulse;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewNormal;
varying float vLinearDepth;

void main() {
  // Occlude portal cleanly behind nearer street walls/pillars
  vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  vec4 sd = texture2D(uSplatDepth, screenUv);
  if (sd.a > 0.001 && sd.r > 0.0 && vLinearDepth > sd.r + 0.12) {
    discard;
  }

  vec3 viewDir = normalize(uCameraPos - vWorldPos);
  float ndotv = abs(dot(normalize(vWorldNormal), viewDir));
  float edge = 1.0 - clamp(ndotv, 0.0, 1.0);

  // Keep the entire central doorway 100% clear so the other world looks crisp like a real window!
  if (edge < 0.42) discard;

  // Polar angle around the circular portal silhouette in view space
  float theta = atan(vViewNormal.y, vViewNormal.x);

  // Silky counter-rotating orbital energy wisps flowing AROUND the portal ring
  float wisp1 = 0.5 + 0.5 * sin(theta * 5.0 - uTime * 2.6 + edge * 6.0);
  float wisp2 = 0.5 + 0.5 * sin(theta * 9.0 + uTime * 3.9 - edge * 8.0);
  float wisp3 = 0.5 + 0.5 * sin(theta * 15.0 - uTime * 5.2);
  float swirl = wisp1 * 0.45 + wisp2 * 0.35 + wisp3 * 0.2;

  // Soft outer corona + mid-rim orbital plasma + razor-sharp white-hot singularity lip
  float softHalo = smoothstep(0.42, 0.92, edge) * pow(edge, 3.2) * 0.34;
  float orbitalBand = smoothstep(0.68, 0.96, edge) * pow(edge, 4.8) * (0.45 + swirl * 0.75);
  float hotLip = pow(edge, 11.0) * 1.35;

  float pulseBoost = 1.0 + uActivePulse * 0.45;
  float alpha = clamp((softHalo + orbitalBand + hotLip) * pulseBoost, 0.0, 0.98);
  if (alpha < 0.012) discard;

  vec3 col = mix(uColor, vec3(1.0), clamp(hotLip * 0.78 + swirl * pow(edge, 6.0) * 0.35, 0.0, 0.95));
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * Subtle ground-anchor ring on the pavement directly beneath each portal
 * so portals feel physically grounded in the street rather than floating.
 */
export const PORTAL_GROUND_VERT = /* glsl */ `
varying vec2 vLocalUv;
varying float vLinearDepth;

void main() {
  vLocalUv = uv * 2.0 - 1.0;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * wp;
  vLinearDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

export const PORTAL_GROUND_FRAG = /* glsl */ `
precision highp float;

uniform vec3 uColor;
uniform float uTime;

varying vec2 vLocalUv;

void main() {
  float r = length(vLocalUv);
  if (r > 1.0) discard;

  float angle = atan(vLocalUv.y, vLocalUv.x);
  float dash = 0.7 + 0.3 * sin(angle * 8.0 - uTime * 3.0);

  // Crisp inner base ring + soft radial ground glow
  float ring1 = exp(-abs(r - 0.56) * 28.0) * 0.65 * dash;
  float ring2 = exp(-abs(r - 0.76) * 34.0) * 0.32;
  float pool = (1.0 - smoothstep(0.0, 0.85, r)) * 0.14;

  float alpha = clamp(ring1 + ring2 + pool, 0.0, 0.85);
  if (alpha < 0.01) discard;

  vec3 col = mix(uColor, vec3(1.0), ring1 * 0.55);
  gl_FragColor = vec4(col, alpha);
}
`;
