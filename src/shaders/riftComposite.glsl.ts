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
uniform float uInversionFlash; // 0..1 reality-flip shock
uniform int uVisionMode;       // 0 = photoreal + relight, 1 = LiDAR depth/normals, 2 = reality ID X-ray

varying vec2 vUv;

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
  vec2 texelStep = 1.0 / max(uResolution, vec2(1.0));
  vec4 depthSample = texture2D(uSplatDepth, vUv);
  bool hasSurface = depthSample.a > 0.001 && depthSample.r > 0.0 && depthSample.r < 5000.0;
  float linearDepth = hasSurface ? depthSample.r : 1000.0;

  // Detect pixel-exact seam between World A and World B via modelId channel (.g)
  float seamFactor = 0.0;
  if (hasSurface) {
    float idC = decodeModelLo(depthSample);
    vec4 dR = texture2D(uSplatDepth, vUv + vec2(texelStep.x * 1.5, 0.0));
    vec4 dL = texture2D(uSplatDepth, vUv - vec2(texelStep.x * 1.5, 0.0));
    vec4 dU = texture2D(uSplatDepth, vUv + vec2(0.0, texelStep.y * 1.5));
    vec4 dD = texture2D(uSplatDepth, vUv - vec2(0.0, texelStep.y * 1.5));
    if (dR.a > 0.001 && abs(decodeModelLo(dR) - idC) > 0.5) seamFactor += 0.35;
    if (dL.a > 0.001 && abs(decodeModelLo(dL) - idC) > 0.5) seamFactor += 0.35;
    if (dU.a > 0.001 && abs(decodeModelLo(dU) - idC) > 0.5) seamFactor += 0.35;
    if (dD.a > 0.001 && abs(decodeModelLo(dD) - idC) > 0.5) seamFactor += 0.35;
    seamFactor = clamp(seamFactor, 0.0, 1.0);
  }

  // Subtle chromatic aberration on reality seams + reality-inversion flash
  float chromaShift = seamFactor * 0.0035 + uInversionFlash * 0.012;
  vec2 radialDir = vUv - 0.5;
  vec3 baseColor;
  if (chromaShift > 0.0001) {
    float r = texture2D(uColorTex, vUv + radialDir * chromaShift + vec2(chromaShift * 0.45, 0.0)).r;
    float g = texture2D(uColorTex, vUv).g;
    float b = texture2D(uColorTex, vUv - radialDir * chromaShift - vec2(chromaShift * 0.45, 0.0)).b;
    baseColor = vec3(r, g, b);
  } else {
    baseColor = texture2D(uColorTex, vUv).rgb;
  }

  if (hasSurface) {
    vec3 worldPos = reconstructWorldPos(vUv, linearDepth);

    // Screen-space surface normal from reconstructed 3D splat depth
    vec3 dpdx = dFdx(worldPos);
    vec3 dpdy = dFdy(worldPos);
    vec3 surfNormal = normalize(cross(dpdx, dpdy));
    float normalValid = step(1e-6, dot(dpdx, dpdx) + dot(dpdy, dpdy));

    // Optional Diagnostic Vision Modes (T key)
    if (uVisionMode == 1) {
      float depthBand = 1.0 - smoothstep(0.5, 26.0, linearDepth);
      float contours = smoothstep(0.92, 0.99, abs(sin(worldPos.y * 12.566)));
      vec3 nVis = mix(vec3(0.2, 0.6, 0.9), surfNormal * 0.5 + 0.5, normalValid);
      baseColor = mix(baseColor * 0.22, nVis * (0.35 + 0.85 * depthBand), 0.82);
      baseColor += vec3(0.0, 0.95, 0.85) * contours * 0.45 * depthBand;
    } else if (uVisionMode == 2) {
      float idC = decodeModelLo(depthSample);
      vec3 tint = idC < 0.5 ? vec3(0.08, 0.72, 1.0) : vec3(1.0, 0.22, 0.48);
      float luma = dot(baseColor, vec3(0.299, 0.587, 0.114));
      baseColor = mix(vec3(luma), tint * (0.3 + luma * 0.95), 0.72);
    }

    // Dynamic 3D Portal Illumination & Spatial Seam Energy onto surrounding splats
    vec3 portalLight = vec3(0.0);
    vec3 nearestRimColor = vec3(0.0, 0.9, 1.0);
    float minShellDist = 999.0;

    for (int i = 0; i < 6; i++) {
      if (i >= uPortalCount) break;
      vec3 pCenter = uPortals[i].xyz;
      float pRadius = uPortals[i].w;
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

      // 3D point/shell light cast onto real brick walls & cobblestones outside/around the rift
      float distToShell = max(shellDist, 0.05);
      vec3 lightDir = normalize(toPortal + vec3(0.0, 0.0001, 0.0));
      float ndotl = mix(0.6, max(dot(surfNormal, lightDir), 0.22), normalValid);
      float caustic = 0.78 + 0.22 * sin(worldPos.x * 5.0 + worldPos.z * 5.0 - uTime * 3.8 + float(i));
      float atten = 1.0 / (1.0 + distToShell * distToShell * 2.6);
      float rangeMask = 1.0 - smoothstep(0.0, pRadius * 2.4 + 2.2, distToShell);
      portalLight += pColor * atten * rangeMask * ndotl * caustic * 0.62;

      // Crisp volumetric fracture burn right where the portal slices real geometry
      float fractureBand = exp(-shellDist * 18.0);
      portalLight += mix(pColor, vec3(1.0), 0.55) * fractureBand * 1.15;
    }

    baseColor += portalLight;
    baseColor += mix(nearestRimColor, vec3(1.0), 0.45) * seamFactor * 0.65;

    // 3D LiDAR / Sonar Shockwave Ring
    if (uShockwaveLife > 0.001) {
      float distFromOrigin = length(worldPos - uShockwave.xyz);
      float waveRadius = uShockwave.w;
      float delta = distFromOrigin - waveRadius;

      // Leading razor pulse
      float leadCrest = exp(-abs(delta) * 5.5) * uShockwaveLife;
      // Trailing 3.8m holographic topographic wake
      float wake = smoothstep(-3.8, 0.0, delta) * (1.0 - smoothstep(0.0, 0.12, delta)) * uShockwaveLife;

      float elevLines = smoothstep(0.88, 0.98, abs(sin(worldPos.y * 15.7)));
      float xzGrid = max(
        smoothstep(0.95, 0.995, abs(sin(worldPos.x * 6.283))),
        smoothstep(0.95, 0.995, abs(sin(worldPos.z * 6.283)))
      );
      float normalEdge = clamp(length(fwidth(surfNormal)) * 1.4, 0.0, 1.0) * normalValid;

      vec3 sonarColor = mix(vec3(0.0, 0.96, 0.88), vec3(0.55, 0.35, 1.0), clamp(-delta / 3.8, 0.0, 1.0));
      baseColor += vec3(0.55, 1.0, 0.96) * leadCrest * 1.25;
      baseColor += sonarColor * wake * (0.22 + elevLines * 0.5 + xzGrid * 0.35 + normalEdge * 0.45);
    }
  }

  // Reality-inversion flash + subtle cinematic vignette
  if (uInversionFlash > 0.001) {
    baseColor = mix(baseColor, vec3(1.0) - baseColor * 0.35, uInversionFlash * 0.55);
  }
  float vig = 1.0 - dot(radialDir, radialDir) * 0.32;
  baseColor *= clamp(vig, 0.65, 1.0);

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

// Compact 3D value noise for plasma filaments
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
  // Occlude the 3D portal shell behind nearer Gaussian splats!
  vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  vec4 sd = texture2D(uSplatDepth, screenUv);
  if (sd.a > 0.001 && sd.r > 0.0 && vLinearDepth > sd.r + 0.045) {
    discard;
  }

  vec3 viewDir = normalize(uCameraPos - vWorldPos);
  float ndotv = abs(dot(normalize(vWorldNormal), viewDir));

  // Razor-thin Fresnel event horizon so the interior stays 100% crystal-clear World B splats
  float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), 4.2);

  float n1 = noise3(vLocalPos * 5.5 + vec3(uTime * 1.4, -uTime * 1.1, uTime * 0.8));
  float n2 = noise3(vLocalPos * 12.0 - vec3(uTime * 2.3, uTime * 1.7, -uTime * 1.9));
  float plasma = smoothstep(0.38, 0.88, n1 * 0.65 + n2 * 0.35);

  float alpha = fresnel * (0.38 + plasma * 0.62 + uActivePulse * 0.35);
  // Subtle equatorial scan filament
  float ring = exp(-abs(sin(vLocalPos.y * 14.0 - uTime * 3.2)) * 22.0) * pow(1.0 - ndotv, 2.2) * 0.35;
  alpha = clamp(alpha + ring, 0.0, 0.92);

  if (alpha < 0.015) discard;

  vec3 hotCore = mix(uColor, vec3(1.0), clamp(fresnel * plasma * 0.85 + uActivePulse * 0.3, 0.0, 1.0));
  gl_FragColor = vec4(hotCore, alpha);
}
`;
