"use strict";

(() => {
  const { clamp, mix } = RiverPhysics;
  const vertex = `#version 300 es
  precision highp float;

  in vec3 aCell;
  in vec3 aTree;
  in vec4 aAnimal;
  uniform int uForestPass;
  out float vTree;
  out float vAnimal;
  uniform highp sampler2D uGrid;
  uniform vec2 uSize;
  uniform vec3 uRight, uUp, uEye;
  uniform vec2 uFrame, uOffset;
  uniform float uRelief, uPreset, uTime;

  out vec2 vCell;
  out vec3 vWorld;
  out float vWall;
  out float vShade;
  out vec3 vNormal;

  void main() {
    vTree = 0.0;
    vAnimal = 0.0;
    if (uForestPass == 2) {
      vec4 base = texelFetch(uGrid, ivec2(aAnimal.xy + 0.5), 0);
      float kind = floor(aAnimal.w / 10.0);
      float size = (aAnimal.w - kind * 10.0) * 6.2;
      float bob = abs(sin(uTime * 4.5 + aAnimal.x * 1.7 + aAnimal.y)) * 0.22;
      float c = cos(aAnimal.z);
      float s = sin(aAnimal.z);
      mat2 rot = mat2(c, s, -s, c);
      vec2 xy = (aAnimal.xy - (uSize - 1.0) * 0.5) * 4.0 + rot * aCell.xy * size;
      vec3 world = vec3(xy, base.r * uRelief + (aCell.z * size) + bob);
      gl_Position = vec4((vec2(dot(uRight, world), dot(uUp, world)) - uOffset) / uFrame, -dot(uEye, world) / 3200.0, 1.0);
      if (base.g > 0.12) gl_Position = vec4(3,3,3,1);
      vWorld = world;
      vCell = aAnimal.xy;
      vAnimal = 1.0;
      vWall = 0.0;
      vShade = kind;
      vNormal = vec3(rot * aCell.xy, max(0.25, aCell.z));
      return;
    }
    if (uForestPass == 1) {
      vec4 base = texelFetch(uGrid, ivec2(aTree.xy + 0.5), 0);
      float spin = aTree.z * 5.3;
      mat2 rotation = mat2(cos(spin), sin(spin), -sin(spin), cos(spin));
      vec2 xy = (aTree.xy - (uSize - 1.0) * 0.5) * 4.0 + rotation * aCell.xy * aTree.z;
      vec3 world = vec3(xy, base.r * uRelief + aCell.z * aTree.z);
      gl_Position = vec4((vec2(dot(uRight, world), dot(uUp, world)) - uOffset) / uFrame, -dot(uEye, world) / 3200.0, 1.0);
      if (base.g > 0.08 || (uPreset > 1.5 && uPreset < 2.5 && base.r < 115.0) || (uPreset > 3.5 && base.r > 88.0)) {
        gl_Position = vec4(3,3,3,1);
      }
      vWorld = world;
      vCell = aTree.xy;
      vTree = 1.0;
      vWall = 0.0;
      vShade = aCell.z;
      vNormal = vec3(rotation * aCell.xy, 0.18);
      return;
    }
    vec4 cell = texelFetch(uGrid, ivec2(aCell.xy), 0);
    float top = cell.r + cell.g * smoothstep(0.018, 0.15, cell.g);
    float elevation = aCell.z > 1.5 ? min(-8.0, top - 4.0) : top;
    vec3 world = vec3((aCell.xy - (uSize - 1.0) * 0.5) * 4.0, elevation * uRelief);
    gl_Position = vec4((vec2(dot(uRight, world), dot(uUp, world)) - uOffset) / uFrame,
      -dot(uEye, world) / 3200.0, 1.0);
    vWorld = world;
    vCell = aCell.xy;
    vWall = min(1.0, aCell.z);
    vShade = 0.0;
    ivec2 ij = ivec2(aCell.xy);
    ivec2 end = ivec2(uSize) - 1;
    float dx = texelFetch(uGrid, min(ij + ivec2(1,0), end), 0).r - texelFetch(uGrid, max(ij - ivec2(1,0), ivec2(0)), 0).r;
    float dy = texelFetch(uGrid, min(ij + ivec2(0,1), end), 0).r - texelFetch(uGrid, max(ij - ivec2(0,1), ivec2(0)), 0).r;
    vNormal = vec3(-dx * uRelief, -dy * uRelief, 8.0);

    // Sample the ridges between this vertex and the sun.
    if (aCell.z == 0.0) {
      for (float s = 1.0; s <= 14.0; s++) {
        float distance = s * s * 0.66;
        vec2 sampleCell = aCell.xy + normalize(vec2(-0.72, -0.51)) * distance;
        ivec2 address = ivec2(clamp(sampleCell + 0.5, vec2(0.0), uSize - 1.0));
        float obstruction = (texelFetch(uGrid, address, 0).r - top) * uRelief - distance * 2.3;
        vShade = max(vShade, smoothstep(0.5, 9.0 + distance * 0.06, obstruction));
      }
    }
  }`;

  const fragment = `#version 300 es
  precision highp float;

  uniform highp sampler2D uGrid;
  uniform vec2 uSize;
  uniform vec3 uEye;
  uniform float uTime, uPreset, uSeason;
  uniform int uLayer;
  uniform vec3 uBrush;
  in vec2 vCell;
  in vec3 vWorld;
  in float vWall;
  in float vTree;
  in float vAnimal;
  in float vShade;
  in vec3 vNormal;
  uniform sampler2D uGround;
  uniform float uMaterial, uRain;
  out vec4 outColor;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f *= f * clamp(3.0 - 2.0 * f, 0.0, 3.0);
    return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
      mix(hash(i + vec2(0,1)), hash(i + 1.0), f.x), f.y);
  }

  float detail(vec2 p) {
    return 0.52 * noise(p) + 0.27 * noise(p * 2.07 + 6.0)
      + 0.14 * noise(p * 4.21 - 12.0) + 0.07 * noise(p * 8.61);
  }

  vec4 sampleGrid(vec2 p) {
    p = clamp(p, vec2(0.0), uSize - 1.001);
    ivec2 i = ivec2(p);
    vec2 f = fract(p);
    return mix(mix(texelFetch(uGrid, i, 0), texelFetch(uGrid, i + ivec2(1, 0), 0), f.x),
      mix(texelFetch(uGrid, i + ivec2(0, 1), 0), texelFetch(uGrid, i + ivec2(1, 1), 0), f.x), f.y);
  }

  float riverPattern(vec2 point) {
    return noise(point) * 0.7 + noise(point * 2.7 + 17.0) * 0.3;
  }

  void main() {
    const vec3 sun = vec3(-0.708, -0.501, 0.496);
    vec3 normal = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    if (dot(normal, uEye) < 0.0) normal = -normal;
    if (vAnimal > 0.5) {
      vec3 coat = vShade < 0.5 ? vec3(0.95, 0.93, 0.87)
        : (vShade < 1.5 ? vec3(0.73, 0.48, 0.29)
        : (vShade < 2.5 ? vec3(0.35, 0.25, 0.19) : vec3(0.84, 0.66, 0.40)));
      float sunlit = max(0.0, dot(normalize(vNormal), sun));
      outColor = vec4(coat * (0.58 + 0.52 * sunlit) * (1.0 - uRain * 0.14), 1.0);
      return;
    }
    if (vTree > 0.5) {
      float hue = hash(floor(vCell));
      float autumn = hash(floor(vCell) + vec2(19.0, 7.0));
      vec3 branch = mix(vec3(0.055,0.18,0.11), vec3(0.22,0.34,0.15), hue);
      if (uSeason < 0.5) {
        branch = mix(vec3(0.11,0.29,0.12), vec3(0.32,0.48,0.18), hue);
      } else if (uSeason > 1.5 && uSeason < 2.5) {
        vec3 fallColor = autumn < 0.35 ? vec3(0.68,0.22,0.10) : (autumn < 0.72 ? vec3(0.76,0.46,0.12) : vec3(0.54,0.36,0.11));
        branch = mix(branch, fallColor, 0.78);
      } else if (autumn > 0.84 && uPreset < 0.5 && uSeason < 1.5) {
        branch = mix(branch, vec3(0.56, 0.42, 0.14), 0.72);
      }
      if (uPreset > 2.5 && uPreset < 3.5) branch = mix(vec3(0.035,0.20,0.08), vec3(0.15,0.36,0.12), hue);
      float sunlit = max(0.0, dot(normalize(vNormal), sun));
      float tips = smoothstep(0.13,0.89,vShade);
      if (uSeason > 2.5) branch = mix(branch * 0.75, vec3(0.86,0.91,0.96), 0.25 + tips * 0.65);
      vec3 needles = branch * (0.55 + 0.62 * sunlit + 0.30 * tips);
      outColor = vec4(needles * (1.0 - uRain * 0.12), 1);
      return;
    }
    vec2 p = vCell;
    float mottling = detail(p * 0.19 + vec2(7.0, 2.0));
    float speckle = noise(p * 1.63);
    float grain = hash(gl_FragCoord.xy);
    vec3 color;

    if (vWall > 0.5) {
      float band = vWorld.z * 0.083 + noise(p * 0.055) * 0.58;
      float seam = detail(vec2((p.x + p.y) * 0.21, band * 1.2));
      float strata = 0.42 + 0.18 * sin(band * 3.1 + 4.2 * seam) + 0.21 * noise(vec2(band * 9.0, (p.x + p.y) * 0.42));
      vec3 soil = mix(vec3(0.13, 0.12, 0.10), vec3(0.49, 0.40, 0.29), strata);
      float edge = smoothstep(-14.0, 13.0, vWorld.z);
      color = soil * (0.53 + 0.35 * edge + 0.22 * max(0.0, dot(normal, sun)));
    } else {
      normal = normalize(vNormal);
      vec4 cell = sampleGrid(p);
      float height = cell.r;
      float depth = cell.g;
      float speed = length(cell.ba);
      float canyonTone = float(uPreset > 0.5 && uPreset < 1.5);
      float grandTone = float(uPreset > 1.5 && uPreset < 2.5);
      float amazonTone = float(uPreset > 2.5 && uPreset < 3.5);
      float himalayaTone = float(uPreset > 3.5);
      float grade = 1.0 - normal.z;
      float rockiness = smoothstep(0.15, 0.48, grade + (mottling - 0.48) * 0.36);
      float altitude = smoothstep(33.0, 108.0 + canyonTone * 12.0, height + (mottling - 0.5) * 33.0);
      float forest = smoothstep(0.33 - amazonTone * 0.14, 0.69, mottling + altitude * 0.12) * (1.0 - rockiness);
      vec2 uv = (vWorld.xy + 12.0 * vec2(mottling, speckle * 0.12)) / 205.0;
      vec3 photo = texture(uGround, uv).rgb;
      vec3 grass = mix(vec3(0.37,0.44,0.24), vec3(0.59,0.59,0.33), mottling);
      if (uSeason < 0.5) grass = mix(grass, vec3(0.30,0.52,0.22), 0.48);
      if (uSeason > 1.5 && uSeason < 2.5) grass = mix(grass, vec3(0.58,0.43,0.20), 0.55);
      if (uSeason > 2.5) grass = mix(grass, vec3(0.54,0.58,0.56), 0.45);
      grass = mix(grass, vec3(0.14,0.34,0.14), amazonTone * 0.62);
      grass = mix(grass, vec3(0.60,0.44,0.29), grandTone * 0.72);
      vec3 grassland = mix(grass, photo * vec3(1.15,1.22,1.13), 0.78 * uMaterial * (1.0 - 0.55 * grandTone));
      grassland *= 1.0 - forest * 0.12;
      float cracks = detail(vec2(p.x * 0.5 + p.y * 0.61, p.y * 1.65 - p.x * 0.27));
      vec3 stone = mix(vec3(0.29, 0.30, 0.267), vec3(0.63, 0.588, 0.463), cracks);
      stone = mix(stone, vec3(0.58, 0.42, 0.27) * (0.63 + 0.65 * cracks), canyonTone * 0.69);
      float strataBand = 0.5 + 0.5 * sin(height * 0.28 + mottling * 2.2);
      vec3 redRock = mix(vec3(0.56, 0.24, 0.14), vec3(0.79, 0.44, 0.24), strataBand) * (0.76 + 0.38 * cracks);
      stone = mix(stone, redRock, grandTone * 0.88);
      vec3 dry = mix(grassland, stone, clamp(rockiness * 0.85 + altitude * 0.27 + grandTone * 0.38, 0.0, 1.0));
      float peakSnow = float(uPreset < 0.5) * smoothstep(168.0, 224.0, height + (mottling - 0.5) * 26.0) * (1.0 - smoothstep(0.40, 0.78, grade));
      float springSnow = float(uSeason < 0.5) * smoothstep(118.0, 172.0, height + (mottling - 0.5) * 24.0) * (1.0 - smoothstep(0.40, 0.78, grade));
      float winterSnow = float(uSeason > 2.5) * smoothstep(16.0, 68.0, height + (mottling - 0.5) * 22.0) * (1.0 - smoothstep(0.46, 0.84, grade));
      float snow = max(max(peakSnow, max(springSnow, winterSnow)), himalayaTone * smoothstep(92.0, 148.0, height + (mottling - 0.5) * 28.0) * (1.0 - smoothstep(0.38, 0.76, grade)));
      dry = mix(dry, vec3(0.90, 0.94, 0.98), snow);
      dry *= mix(1.0, 0.79, uRain);
      float shore = smoothstep(0.01, 0.15, depth) * (1.0 - smoothstep(0.13, 0.32, depth));
      vec2 margin = vec2(2.7 + mottling * 2.0, 0.0);
      float nearby = max(max(sampleGrid(p + margin).g, sampleGrid(p - margin).g),
                         max(sampleGrid(p + margin.yx).g, sampleGrid(p - margin.yx).g));
      float wideNear = max(max(sampleGrid(p + margin * 2.4).g, sampleGrid(p - margin * 2.4).g),
                           max(sampleGrid(p + margin.yx * 2.4).g, sampleGrid(p - margin.yx * 2.4).g));
      float riparian = smoothstep(0.04, 0.45, wideNear) * (1.0 - rockiness) * (1.0 - grandTone * 0.75);
      dry = mix(dry, vec3(0.17, 0.39, 0.18) * (0.85 + 0.3 * mottling), riparian * 0.45);
      float gravel = smoothstep(0.08, 0.58, nearby) * (1.0 - smoothstep(0.01, 0.26, grade));
      vec3 pebbles = mix(vec3(0.36,0.34,0.26), vec3(0.73,0.69,0.54), 0.70 * speckle + 0.30 * mottling);
      dry = mix(dry, pebbles * (1.0 - uRain * 0.14), max(shore, gravel * 0.88));
      float diffuse = max(0.0, dot(normal, sun));
      float cloudShadow = 0.87 + 0.16 * noise(p * 0.022 + vec2(uTime * 0.008, uTime * 0.003));
      color = dry * (0.64 + 0.78 * diffuse * cloudShadow * (1.0 - vShade * 0.77)) * (0.92 + 0.18 * speckle)
        + vec3(0.025, 0.044, 0.052) * (1.0 - diffuse * 0.8);
      float haze = clamp((0.18 - clamp(height / 320.0, 0.0, 0.18)) * (0.45 + 0.55 * uRain), 0.0, 0.16);
      color = mix(color, vec3(0.56, 0.67, 0.74), haze);

      if (uLayer != 0) {
        // Desaturate the land beneath the analytic overlays.
        float value = dot(color, vec3(0.2126, 0.7152, 0.0722));
        color = mix(color, vec3(0.69, 0.9, 0.82) * value, 0.49) * 0.72;
      }
      if (depth > 0.009) {
        float phase = fract(uTime * 0.18);
        float phase2 = fract(phase + 0.5);
        vec2 velocity = cell.ba * 1.38;
        vec2 flowDir = cell.ba / max(0.15, speed);
        vec2 uvA = p - velocity * phase;
        vec2 uvB = p - velocity * phase2;
        vec2 basis = mix(vec2(1.0, 0.0), flowDir, smoothstep(0.01, 0.3, speed));
        vec2 a = vec2(dot(uvA, basis), dot(uvA, vec2(-basis.y, basis.x)));
        vec2 b = vec2(dot(uvB, basis), dot(uvB, vec2(-basis.y, basis.x)));
        float ripple = mix(riverPattern(b * vec2(0.49, 2.1)), riverPattern(a * vec2(0.49, 2.1)),
          1.0 - abs(2.0 * phase - 1.0));
        float wave = sin(dot(p, vec2(2.4, 1.2)) - uTime * 1.7) * 0.5 + 0.5;
        vec3 waterNormal = normalize(vec3((ripple - 0.5) * 0.29, (wave - 0.5) * 0.18, 1.0));
        float shimmer = pow(max(0.0, dot(waterNormal, normalize(uEye + sun))), 14.0);
        float clarity = exp(-1.25 * depth);
        vec3 water = mix(vec3(0.032, 0.195, 0.285), vec3(0.24, 0.56, 0.49), clarity);
        float fresnel = pow(1.0 - max(0.0, dot(waterNormal, uEye)), 3.0);
        water = mix(water, vec3(0.55, 0.68, 0.73), 0.12 + fresnel * 0.65 + uRain * 0.10);
        water = mix(water, pebbles * vec3(0.64,0.85,0.76), 0.62 * exp(-4.0 * depth));
        water *= (0.84 + 0.31 * ripple) * (1.0 - vShade * 0.28);
        water += vec3(0.38, 0.48, 0.40) * shimmer * 0.60;
        float foam = smoothstep(0.72, 0.9, ripple) * smoothstep(0.65, 2.8, speed);
        float edge = (1.0 - smoothstep(0.055, 0.22, depth)) * smoothstep(0.01, 0.035, depth);
        water = mix(water, vec3(0.75, 0.93, 0.84), max(foam, edge * ripple * 0.37));
        if (uLayer == 1) {
          float ramp = clamp(speed / 4.0, 0.0, 1.0);
          water = mix(mix(vec3(0.61, 0.89, 0.80), vec3(0.91, 0.83, 0.43), min(1.0, ramp * 2.0)),
            vec3(1.0, 0.58, 0.35), max(0.0, ramp * 2.0 - 1.0));
        } else if (uLayer == 2) {
          float ramp = clamp(depth / 4.0, 0.0, 1.0);
          water = mix(vec3(0.48, 0.89, 0.79), vec3(0.10, 0.21, 0.49), sqrt(ramp));
        }
        color = mix(color, water, smoothstep(0.009, 0.12, depth));
      }

      if (uBrush.z > 0.0) {
        float d = length(p - uBrush.xy);
        float width = max(0.08, fwidth(d));
        float ring = 1.0 - smoothstep(0.0, width * 1.7, abs(d - uBrush.z));
        color = mix(color, vec3(0.085, 0.19, 0.14), (1.0 - smoothstep(width, width * 2.7, abs(d - uBrush.z))) * 0.55);
        color = mix(color, vec3(0.92, 1.0, 0.90), ring);
      }
    }
    outColor = vec4(clamp(color + (grain - 0.5) * 0.004, 0.0, 1.0), 1.0);
  }`;

  function program(gl) {
    const result = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        gl.deleteProgram(result);
        throw new Error(message);
      }
      gl.attachShader(result, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(result);
    if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(result);
      gl.deleteProgram(result);
      throw new Error(message);
    }
    return result;
  }

  function mesh(width, height) {
    const vertices = [];
    const indices = [];
    function quad(a, b, c, d) {
      indices.push(a, b, c, b, d, c);
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        vertices.push(x, y, 0);
        if (x + 1 < width && y + 1 < height) quad(i, i + 1, i + width, i + width + 1);
      }
    }
    const boundary = [
      ...Array.from({ length: width }, (_, x) => [x, 0]),
      ...Array.from({ length: height - 1 }, (_, y) => [width - 1, y + 1]),
      ...Array.from({ length: width - 1 }, (_, x) => [width - x - 2, height - 1]),
      ...Array.from({ length: height - 2 }, (_, y) => [0, height - y - 2])
    ];
    const start = vertices.length / 3;
    boundary.forEach(([x, y], i) => {
      const column = vertices.length / 3;
      const next = start + ((i + 1) % boundary.length) * 2;
      vertices.push(x, y, 1, x, y, 2);
      quad(column, next, column + 1, next + 1);
    });
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
  }

  const dot = ([a, b, c], [x, y, z]) => a * x + b * y + c * z;

  class ReliefCamera {
    constructor(model) {
      this.model = model;
      this.azimuth = -0.18;
      this.tilt = 0.66;
      this.centerZ = 0;
      this.updateBasis();
    }

    updateBasis() {
      const sin = Math.sin(this.azimuth);
      const cos = Math.cos(this.azimuth);
      this.right = [cos, -sin, 0];
      this.up = [-sin * Math.cos(this.tilt), -cos * Math.cos(this.tilt), Math.sin(this.tilt)];
      this.eye = [sin * Math.sin(this.tilt), cos * Math.sin(this.tilt), Math.cos(this.tilt)];
    }

    fit(aspect) {
      const { width, height, name, bed } = this.model;
      this.azimuth = -0.18;
      this.tilt = 0.66;
      this.updateBasis();
      this.exaggeration = name === "valley" ? 1.25
        : (name === "canyon" || name === "grandcanyon" || name === "himalayas" ? 1.05 : 1.43);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < bed.length; i++) {
        const x = (i % width - (width - 1) * 0.5) * 4;
        const y = (Math.floor(i / width) - (height - 1) * 0.5) * 4;
        const z = (bed[i] + 1) * this.exaggeration;
        const top = [x, y, z];
        const bottom = [x, y, -8 * this.exaggeration];
        const right = dot(this.right, top);
        minX = Math.min(minX, right);
        maxX = Math.max(maxX, right);
        minY = Math.min(minY, dot(this.up, bottom));
        maxY = Math.max(maxY, dot(this.up, top));
        minZ = Math.min(minZ, -8 * this.exaggeration);
        maxZ = Math.max(maxZ, z);
      }
      this.centerZ = (minZ + maxZ) * 0.5;
      const halfWidth = (maxX - minX) * 0.5;
      const halfHeight = (maxY - minY) * 0.5;
      const frameWidth = Math.max(halfWidth / 0.94, halfHeight * aspect / 0.82);
      this.fullFrame = [frameWidth, frameWidth / aspect];
      this.zoom = name === "valley" ? 1.65 : 2.35;
      this.frame = this.fullFrame.map(size => size / this.zoom);
      this.home = [(maxX + minX) * 0.5, (maxY + minY) * 0.5];
      this.offset = [...this.home];
    }

    rotate(dAzimuth, dTilt) {
      const relX = this.offset[0] - this.home[0];
      const relY = this.offset[1] - this.home[1];
      this.azimuth += dAzimuth;
      this.tilt = clamp(this.tilt + dTilt, 0.24, 1.32);
      this.updateBasis();
      this.home = [0, this.centerZ * Math.sin(this.tilt)];
      this.offset = [this.home[0] + relX, this.home[1] + relY];
      this.pan(0, 0);
    }

    zoomAt(value, u = 0.5, v = 0.5) {
      const before = this.frame;
      this.zoom = clamp(value, 1, 12);
      this.frame = this.fullFrame.map(size => size / this.zoom);
      this.offset[0] += (2*u - 1) * (before[0] - this.frame[0]);
      this.offset[1] += (1 - 2*v) * (before[1] - this.frame[1]);
      this.pan(0, 0);
    }

    pan(dx, dy) {
      for (const [axis, delta] of [dx, dy].entries()) {
        const limit = this.fullFrame[axis] - this.frame[axis];
        this.offset[axis] = clamp(this.offset[axis] + delta * this.frame[axis] * 2, this.home[axis] - limit, this.home[axis] + limit);
      }
    }

    height(x, y) {
      const { model } = this;
      const left = clamp(Math.floor(x), 0, model.width - 2);
      const top = clamp(Math.floor(y), 0, model.height - 2);
      const dx = clamp(x - left, 0, 1);
      const dy = clamp(y - top, 0, 1);
      const i = top * model.width + left;
      const sample = (index) => {
        const depth = model.water[index];
        const t = clamp((depth - 0.018) / 0.132, 0, 1);
        return (model.bed[index] + depth * t * t * (3 - 2 * t)) * this.exaggeration;
      };
      const ne = sample(i + 1);
      const sw = sample(i + model.width);
      return dx + dy <= 1
        ? mix(mix(sample(i), ne, dx / Math.max(1e-8, 1 - dy)), sw, dy)
        : mix(mix(sample(i + model.width + 1), sw, (1 - dx) / Math.max(1e-8, dy)), ne, 1 - dy);
    }

    project(x, y, lift = 0) {
      const { width, height } = this.model;
      const p = [(x - (width - 1) * 0.5) * 4, (y - (height - 1) * 0.5) * 4, this.height(x, y) + lift];
      return [(dot(this.right, p) - this.offset[0]) / (2 * this.frame[0]) + 0.5,
        0.5 - (dot(this.up, p) - this.offset[1]) / (2 * this.frame[1])];
    }

    pick(u, v) {
      const { width, height } = this.model;
      const screenX = (2 * u - 1) * this.frame[0] + this.offset[0];
      const screenY = (1 - 2 * v) * this.frame[1] + this.offset[1];
      const ray = this.right.map((value, i) => value * screenX + this.up[i] * screenY);
      const sample = (distance) => {
        const x = (ray[0] + this.eye[0] * distance) / 4 + (width - 1) * 0.5;
        const y = (ray[1] + this.eye[1] * distance) / 4 + (height - 1) * 0.5;
        if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return null;
        return { x, y, gap: ray[2] + this.eye[2] * distance - this.height(x, y) };
      };
      let previous = null;
      for (let distance = 1800; distance >= -1600; distance -= 4) {
        const hit = sample(distance);
        if (hit && hit.gap <= 0) {
          if (!previous && hit.gap < -5) return null;
          let lower = distance;
          let upper = distance + 4;
          for (let i = 0; i < 8; i++) {
            const mid = (lower + upper) * 0.5;
            const point = sample(mid);
            if (point && point.gap <= 0) lower = mid;
            else upper = mid;
          }
          const { x, y } = sample(lower);
          return { x, y };
        }
        previous = hit;
      }
      return null;
    }
  }

  class ReliefMap {
    constructor(canvas, model) {
      this.canvas = canvas;
      this.model = model;
      this.camera = new ReliefCamera(model);
      const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
      if (!gl) throw new Error("WebGL 2 is unavailable");
      this.gl = gl;
      this.program = program(gl);
      this.uniforms = Object.fromEntries(
        ["uSize", "uRight", "uUp", "uEye", "uFrame", "uOffset", "uRelief", "uTime", "uPreset", "uSeason", "uLayer", "uBrush", "uMaterial", "uRain", "uForestPass"]
          .map((name) => [name, gl.getUniformLocation(this.program, name)])
      );
      this.vertexBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
      const location = gl.getAttribLocation(this.program, "aCell");
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
      this.indexBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);

      this.texture = null;
      gl.useProgram(this.program);
      gl.uniform1i(gl.getUniformLocation(this.program, "uGrid"), 0);
      this.ground = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.ground);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([110, 123, 83, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(gl.getUniformLocation(this.program, "uGround"), 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 0, 0);
      this.initTrees();
      this.initAnimals();
      this.resize();
      this.fit();
    }

    resize() {
      const { gl, model } = this;
      const { width, height, size } = model;
      if (this.gridWidth === width && this.gridHeight === height) return;
      this.gridWidth = width;
      this.gridHeight = height;
      const { vertices, indices } = mesh(width, height);
      this.count = indices.length;
      this.data = new Float32Array(size * 4);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      if (this.texture) gl.deleteTexture(this.texture);
      this.texture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.uSize, width, height);
      this.populateTrees();
      this.uploaded = false;
    }

    initTrees() {
      const { gl, model } = this;
      this.treeArray = gl.createVertexArray();
      gl.bindVertexArray(this.treeArray);
      const geometry = [];
      for (let layer = 0; layer < 4; layer++) {
        const base = 0.10 + layer * 0.20;
        const radius = 0.22 - layer * 0.043;
        const crown = [0, 0, Math.min(1, base + 0.40 - layer * 0.03)];
        const edge = i => {
          const angle = 2 * Math.PI * i / 10 + layer * 0.86;
          const width = radius * (i % 2 ? 0.64 : 1);
          return [width * Math.cos(angle), width * Math.sin(angle), base + (i % 2 ? 0.05 : 0)];
        };
        for (let i = 0; i < 10; i++) geometry.push(...edge(i), ...edge(i + 1), ...crown);
      }
      const vertices = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(geometry), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(this.program, "aCell");
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
      this.treeVertices = geometry.length / 3;

      this.treeInstancesBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.treeInstancesBuffer);
      const location = gl.getAttribLocation(this.program, "aTree");
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(location, 1);
      gl.bindVertexArray(null);
      this.treeCount = 0;
    }

    populateTrees() {
      const { gl, model } = this;
      const { grain, noise } = RiverPhysics;
      const instances = [];
      for (let y = 2; y < model.height - 2; y += 2) {
        for (let x = 2; x < model.width - 2; x += 2) {
          const cover = noise(x * 0.053, y * 0.053, 32) * 0.61 + noise(x * 0.016, y * 0.016, 23) * 0.39;
          if (cover < 0.44 || grain(x,y,15) > (cover - 0.42) * 3.1) continue;
          instances.push(x + grain(x,y,1) * 1.8, y + grain(x,y,2) * 1.8, 7 + 12 * grain(x,y,3));
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.treeInstancesBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(instances), gl.STATIC_DRAW);
      this.treeCount = instances.length / 3;
    }

    initAnimals() {
      const { gl } = this;
      this.animalArray = gl.createVertexArray();
      gl.bindVertexArray(this.animalArray);
      const geometry = [];
      const addBox = (cx, cy, cz, sx, sy, sz) => {
        const x0 = cx - sx, x1 = cx + sx, y0 = cy - sy, y1 = cy + sy, z0 = cz - sz, z1 = cz + sz;
        const quads = [
          [[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]],
          [[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[x1,y0,z0]],
          [[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]],
          [[x1,y1,z0],[x0,y1,z0],[x0,y1,z1],[x1,y1,z1]],
          [[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]],
          [[x0,y1,z0],[x0,y0,z0],[x0,y0,z1],[x0,y1,z1]]
        ];
        for (const [a, b, c, d] of quads) geometry.push(...a, ...b, ...c, ...a, ...c, ...d);
      };
      addBox(0.0, 0.0, 0.42, 0.42, 0.16, 0.16);   // torso
      addBox(0.42, 0.0, 0.64, 0.12, 0.10, 0.18);  // neck
      addBox(0.56, 0.0, 0.78, 0.14, 0.11, 0.10);  // head
      addBox(0.48, 0.08, 0.92, 0.05, 0.03, 0.08); // left horn/ear
      addBox(0.48, -0.08, 0.92, 0.05, 0.03, 0.08);// right horn/ear
      for (const lx of [-0.28, 0.28]) {
        for (const ly of [-0.10, 0.10]) addBox(lx, ly, 0.16, 0.06, 0.05, 0.16);
      }
      const meshBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(geometry), gl.STATIC_DRAW);
      const pos = gl.getAttribLocation(this.program, "aCell");
      gl.enableVertexAttribArray(pos);
      gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 0, 0);
      this.animalVertices = geometry.length / 3;

      this.animalBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.animalBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(128 * 4), gl.DYNAMIC_DRAW);
      const inst = gl.getAttribLocation(this.program, "aAnimal");
      gl.enableVertexAttribArray(inst);
      gl.vertexAttribPointer(inst, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(inst, 1);
      gl.bindVertexArray(null);
    }

    fit() {
      const aspect = this.canvas.clientWidth && this.canvas.clientHeight
        ? this.canvas.clientWidth / this.canvas.clientHeight
        : this.model.width / this.model.height;
      this.camera.fit(aspect);
    }

    draw(view, pointer, radius, upload, wildlife) {
      this.resize();
      const { gl, uniforms, model, canvas, camera } = this;
      const scale = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(6000000 / Math.max(1, canvas.clientWidth * canvas.clientHeight)));
      const width = Math.round(canvas.clientWidth * scale);
      const height = Math.round(canvas.clientHeight * scale);
      if (!width || !height) return;
      if (width !== canvas.width || height !== canvas.height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
        const aspect = width / height;
        camera.fullFrame[1] = camera.fullFrame[0] / aspect;
        camera.frame[1] = camera.frame[0] / aspect;
      }
      if (upload || !this.uploaded) {
        for (let i = 0; i < model.size; i++) {
          const n = i * 4;
          this.data[n] = model.bed[i];
          this.data[n + 1] = model.water[i];
          this.data[n + 2] = model.speedX[i];
          this.data[n + 3] = model.speedY[i];
        }
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, model.width, model.height, gl.RGBA, gl.FLOAT, this.data);
        this.uploaded = true;
      }
      if (!this.hasGround && globalThis.riverGround?.naturalWidth) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.ground);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, riverGround);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.activeTexture(gl.TEXTURE0);
        this.hasGround = true;
      }
      gl.uniform1f(uniforms.uMaterial, Number(Boolean(this.hasGround)));
      gl.uniform1f(uniforms.uRain, Math.min(1, Math.sqrt(model.rain / 180)));
      gl.uniform3fv(uniforms.uRight, camera.right);
      gl.uniform3fv(uniforms.uUp, camera.up);
      gl.uniform3fv(uniforms.uEye, camera.eye);
      gl.uniform2fv(uniforms.uFrame, camera.frame);
      gl.uniform2fv(uniforms.uOffset, camera.offset);
      gl.uniform1f(uniforms.uRelief, camera.exaggeration);
      gl.uniform1f(uniforms.uTime, model.time);
      const biome = { canyon: 1, grandcanyon: 2, amazon: 3, himalayas: 4 }[model.name] ?? 0;
      const season = { spring: 0, summer: 1, autumn: 2, winter: 3 }[model.season] ?? 1;
      gl.uniform1f(uniforms.uPreset, biome);
      gl.uniform1f(uniforms.uSeason, season);
      gl.uniform1i(uniforms.uLayer, view === "flow" ? 1 : view === "depth" ? 2 : 0);
      gl.uniform3f(uniforms.uBrush, pointer?.x ?? 0, pointer?.y ?? 0, pointer ? radius : 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform1i(uniforms.uForestPass, 0);
      gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
      if (view === "terrain") {
        gl.uniform1i(uniforms.uForestPass, 1);
        gl.bindVertexArray(this.treeArray);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, this.treeVertices, this.treeCount);
        if (wildlife) {
          const count = wildlife.packInstances(model.time);
          if (count > 0) {
            gl.uniform1i(uniforms.uForestPass, 2);
            gl.bindVertexArray(this.animalArray);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.animalBuffer);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, wildlife.buffer.subarray(0, count * 4));
            gl.drawArraysInstanced(gl.TRIANGLES, 0, this.animalVertices, count);
          }
        }
        gl.bindVertexArray(null);
      }
    }
  }

  globalThis.RiverRelief = { ReliefMap, ReliefCamera };
})();
