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
uniform vec4 uPortalColors[6]; // rgb = linear color, w = shape (0.0 sphere, 1.0 cube)
uniform vec4 uPortalQuats[6];  // xyzw = inverse quaternion for cube distance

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

vec3 rotateByQuat(vec3 v, vec4 q) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float decodeModelLo(vec4 d) {
  return floor(d.g * 255.0 + 0.5);
}

void main() {
  vec2 uv = vUv;

  // Neural strike horizontal tear glitch when hit by an Intelligence
  if (uDamageFlash > 0.01) {
    float band = floor(uv.y * 28.0);
    float jitter = (hash21(vec2(band, floor(uTime * 40.0))) - 0.5) * 0.045 * uDamageFlash;
    uv.x = clamp(uv.x + jitter, 0.001, 0.999);
  }

  vec2 texelStep = 1.0 / max(uResolution, vec2(1.0));
  vec4 depthSample = texture2D(uSplatDepth, uv);
  bool hasSurface = depthSample.a > 0.001 && depthSample.r > 0.0 && depthSample.r < 5000.0;
  float linearDepth = hasSurface ? depthSample.r : 1000.0;

  // Detect pixel-exact seam between Surface Grid and Breach Layer
  float seamFactor = 0.0;
  if (hasSurface) {
    float idC = decodeModelLo(depthSample);
    vec4 dR = texture2D(uSplatDepth, uv + vec2(texelStep.x * 1.5, 0.0));
    vec4 dL = texture2D(uSplatDepth, uv - vec2(texelStep.x * 1.5, 0.0));
    vec4 dU = texture2D(uSplatDepth, uv + vec2(0.0, texelStep.y * 1.5));
    vec4 dD = texture2D(uSplatDepth, uv - vec2(0.0, texelStep.y * 1.5));
    if (dR.a > 0.001 && abs(decodeModelLo(dR) - idC) > 0.5) seamFactor += 0.35;
    if (dL.a > 0.001 && abs(decodeModelLo(dL) - idC) > 0.5) seamFactor += 0.35;
    if (dU.a > 0.001 && abs(decodeModelLo(dU) - idC) > 0.5) seamFactor += 0.35;
    if (dD.a > 0.001 && abs(decodeModelLo(dD) - idC) > 0.5) seamFactor += 0.35;
    seamFactor = clamp(seamFactor, 0.0, 1.0);
  }

  vec2 radialDir = uv - 0.5;
  float radialDistSq = dot(radialDir, radialDir);
  float chromaShift =
    seamFactor * 0.0035 +
    uInversionFlash * 0.014 +
    uDamageFlash * 0.018 +
    uPanic * radialDistSq * 0.012;

  vec3 baseColor;
  if (chromaShift > 0.0001) {
    float r = texture2D(uColorTex, uv + radialDir * chromaShift + vec2(chromaShift * 0.45, 0.0)).r;
    float g = texture2D(uColorTex, uv).g;
    float b = texture2D(uColorTex, uv - radialDir * chromaShift - vec2(chromaShift * 0.45, 0.0)).b;
    baseColor = vec3(r, g, b);
  } else {
    baseColor = texture2D(uColorTex, uv).rgb;
  }

  if (hasSurface) {
    vec3 worldPos = reconstructWorldPos(uv, linearDepth);
    vec3 dpdx = dFdx(worldPos);
    vec3 dpdy = dFdy(worldPos);
    vec3 surfNormal = normalize(cross(dpdx, dpdy));
    float normalValid = step(1e-6, dot(dpdx, dpdx) + dot(dpdy, dpdy));

    // Dynamic 3D Portal Illumination onto real cobblestones & walls
    vec3 portalLight = vec3(0.0);
    vec3 nearestRimColor = vec3(0.0, 0.9, 1.0);
    float minShellDist = 999.0;

    for (int i = 0; i < 6; i++) {
      if (i >= uPortalCount) break;
      vec3 pCenter = uPortals[i].xyz;
      float pRadius = uPortals[i].w;
      if (pRadius < 0.05) continue;
      vec3 pColor = uPortalColors[i].rgb;
      float isCube = uPortalColors[i].w;

      float signedDist;
      vec3 toPortal = pCenter - worldPos;
      if (isCube > 0.5) {
        vec3 localP = rotateByQuat(worldPos - pCenter, uPortalQuats[i]);
        signedDist = sdBox(localP, vec3(pRadius * 0.82));
      } else {
        signedDist = length(toPortal) - pRadius;
      }

      float shellDist = abs(signedDist);
      if (shellDist < minShellDist) {
        minShellDist = shellDist;
        nearestRimColor = pColor;
      }

      float distToShell = max(shellDist, 0.05);
      vec3 lightDir = normalize(toPortal + vec3(0.0, 0.0001, 0.0));
      float ndotl = mix(0.6, max(dot(surfNormal, lightDir), 0.22), normalValid);
      float caustic = 0.78 + 0.22 * sin(worldPos.x * 5.0 + worldPos.z * 5.0 - uTime * 4.2 + float(i));
      float atten = 1.0 / (1.0 + distToShell * distToShell * 2.5);
      float rangeMask = 1.0 - smoothstep(0.0, pRadius * 2.5 + 2.2, distToShell);
      portalLight += pColor * atten * rangeMask * ndotl * caustic * 0.65;

      float fractureBand = exp(-shellDist * 18.0);
      portalLight += mix(pColor, vec3(1.0), 0.55) * fractureBand * 1.15;
    }

    baseColor += portalLight;
    baseColor += mix(nearestRimColor, vec3(1.0), 0.45) * seamFactor * 0.65;

    // 3D Sonar Shockwave Ring
    if (uShockwaveLife > 0.001) {
      float distFromOrigin = length(worldPos - uShockwave.xyz);
      float delta = distFromOrigin - uShockwave.w;
      float leadCrest = exp(-abs(delta) * 5.2) * uShockwaveLife;
      float wake = smoothstep(-3.6, 0.0, delta) * (1.0 - smoothstep(0.0, 0.12, delta)) * uShockwaveLife;
      float elevLines = smoothstep(0.88, 0.98, abs(sin(worldPos.y * 15.7)));
      baseColor += vec3(0.45, 1.0, 0.92) * leadCrest * 1.25;
      baseColor += vec3(0.0, 0.92, 0.82) * wake * (0.2 + elevLines * 0.55);
    }
  }

  // Panic crimson peripheral pulse + analog camcorder grain when hunted
  float grain = (hash21(uv * uResolution + fract(uTime * 60.0)) - 0.5) * (0.035 + uPanic * 0.085 + uDamageFlash * 0.22);
  baseColor += grain;

  float edgeMask = smoothstep(0.12, 0.52, radialDistSq);
  float heartPulse = 0.65 + 0.35 * sin(uTime * (6.0 + uPanic * 11.0));
  baseColor = mix(
    baseColor,
    vec3(0.75, 0.03, 0.12),
    edgeMask * (uPanic * 0.42 * heartPulse + uDamageFlash * 0.65)
  );

  if (uInversionFlash > 0.001) {
    baseColor = mix(baseColor, vec3(0.85, 0.96, 1.0) - baseColor * 0.35, uInversionFlash * 0.55);
  }

  float vig = 1.0 - radialDistSq * (0.38 + uPanic * 0.32);
  baseColor *= clamp(vig, 0.45, 1.0);

  gl_FragColor = vec4(baseColor, 1.0);
}
`;

export const PORTAL_RIM_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying float vLinearDepth;

void main() {
  vLocalPos = position;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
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
varying vec3 vLocalPos;
varying float vLinearDepth;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x),
        mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x),
        mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z
  );
}

void main() {
  vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  vec4 sd = texture2D(uSplatDepth, screenUv);
  if (sd.a > 0.001 && sd.r > 0.0 && vLinearDepth > sd.r + 0.045) {
    discard;
  }

  vec3 viewDir = normalize(uCameraPos - vWorldPos);
  float ndotv = abs(dot(normalize(vWorldNormal), viewDir));
  float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), 4.0);

  float n1 = noise3(vLocalPos * 5.5 + vec3(uTime * 1.6, -uTime * 1.2, uTime * 0.9));
  float n2 = noise3(vLocalPos * 12.0 - vec3(uTime * 2.5, uTime * 1.8, -uTime * 2.0));
  float plasma = smoothstep(0.36, 0.88, n1 * 0.65 + n2 * 0.35);

  float alpha = fresnel * (0.42 + plasma * 0.65 + uActivePulse * 0.45);
  float ring = exp(-abs(sin(vLocalPos.y * 14.0 - uTime * 3.5)) * 20.0) * pow(1.0 - ndotv, 2.2) * 0.35;
  alpha = clamp(alpha + ring, 0.0, 0.94);

  if (alpha < 0.015) discard;

  vec3 hotCore = mix(uColor, vec3(1.0), clamp(fresnel * plasma * 0.85 + uActivePulse * 0.4, 0.0, 1.0));
  gl_FragColor = vec4(hotCore, alpha);
}
`;
