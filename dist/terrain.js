"use strict";

(() => {
  const GRAVITY = 9.81;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const mix = (a, b, fraction) => a + (b - a) * fraction;

  function grain(x, y, seed = 0) {
    const hash = Math.imul(x + 173 * seed, 374761393) + Math.imul(y, 668265263);
    const scrambled = Math.imul(hash ^ (hash >>> 13), 1274126177);
    return ((scrambled ^ (scrambled >>> 16)) >>> 0) / 4294967295;
  }

  function noise(x, y, seed) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const dx = x - ix;
    const dy = y - iy;
    const u = dx * dx * (3 - 2 * dx);
    const v = dy * dy * (3 - 2 * dy);
    return mix(mix(grain(ix, iy, seed), grain(ix + 1, iy, seed), u),
      mix(grain(ix, iy + 1, seed), grain(ix + 1, iy + 1, seed), u), v);
  }

  function fbm(x, y, seed) {
    return 0.52 * noise(x, y, seed)
      + 0.28 * noise(x * 2.02 + 4.1, y * 2.02 + 1.7, seed + 1)
      + 0.13 * noise(x * 4.07 + 8.3, y * 4.07 + 5.2, seed + 2)
      + 0.07 * noise(x * 8.15 + 2.9, y * 8.15 + 9.4, seed + 3);
  }

  function ridged(x, y, seed) {
    let sum = 0;
    let amp = 0.56;
    let freq = 1;
    for (let o = 0; o < 4; o++) {
      const n = 1 - Math.abs(2 * noise(x * freq, y * freq, seed + o * 7) - 1);
      sum += n * n * amp;
      freq *= 2.0;
      amp *= 0.46;
    }
    return sum;
  }

  const landscapes = {
    valley: { seed: 7, gridWidth: 768, gridHeight: 432, cell: 125, discharge: 30000, depth: 2.4 }
  };

  function routeValleyPath(bed, width, height, start, goals) {
    const cw = Math.ceil(width / 4);
    const ch = Math.ceil(height / 4);
    const size = cw * ch;
    const cost = new Float64Array(size).fill(Infinity);
    const parent = new Int32Array(size).fill(-1);
    const goalSet = new Uint8Array(size);
    for (const g of goals) {
      const gx = clamp(Math.round(g.x / 4), 0, cw - 1);
      const gy = clamp(Math.round(g.y / 4), 0, ch - 1);
      goalSet[gy * cw + gx] = 1;
    }

    const heapIdx = [];
    const heapVal = [];
    const push = (idx, val) => {
      heapIdx.push(idx);
      heapVal.push(val);
      let i = heapIdx.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapVal[p] <= heapVal[i]) break;
        [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
        [heapVal[p], heapVal[i]] = [heapVal[i], heapVal[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heapIdx[0];
      const lastIdx = heapIdx.pop();
      const lastVal = heapVal.pop();
      if (heapIdx.length > 0) {
        heapIdx[0] = lastIdx;
        heapVal[0] = lastVal;
        let i = 0;
        while (true) {
          let best = i;
          const l = 2 * i + 1;
          const r = l + 1;
          if (l < heapIdx.length && heapVal[l] < heapVal[best]) best = l;
          if (r < heapIdx.length && heapVal[r] < heapVal[best]) best = r;
          if (best === i) break;
          [heapIdx[i], heapIdx[best]] = [heapIdx[best], heapIdx[i]];
          [heapVal[i], heapVal[best]] = [heapVal[best], heapVal[i]];
          i = best;
        }
      }
      return top;
    };

    const sx = clamp(Math.round(start.x / 4), 0, cw - 1);
    const sy = clamp(Math.round(start.y / 4), 0, ch - 1);
    const sIdx = sy * cw + sx;
    cost[sIdx] = 0;
    push(sIdx, 0);

    const dirs = [[1,0,1],[0,1,1],[0,-1,1],[-1,0,1],[1,1,1.414],[1,-1,1.414],[-1,1,1.414],[-1,-1,1.414]];
    let hit = -1;
    while (heapIdx.length > 0) {
      const cur = pop();
      if (goalSet[cur]) { hit = cur; break; }
      const cx = cur % cw;
      const cy = Math.floor(cur / cw);
      const curBed = bed[Math.min(height - 1, cy * 4) * width + Math.min(width - 1, cx * 4)];
      for (const [dx, dy, dist] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 1 || nx >= cw || ny < 1 || ny >= ch - 1) continue;
        const nIdx = ny * cw + nx;
        const nBed = bed[Math.min(height - 1, ny * 4) * width + Math.min(width - 1, nx * 4)];
        const climb = Math.max(0, nBed - curBed);
        const meander = 0.28 * (0.5 + 0.5 * Math.sin(nx * 0.22 + ny * 0.22));
        const stepCost = dist * (0.35 + meander + 0.025 * nBed + climb * climb * 0.25);
        const nextCost = cost[cur] + stepCost;
        if (nextCost < cost[nIdx]) {
          cost[nIdx] = nextCost;
          parent[nIdx] = cur;
          push(nIdx, nextCost);
        }
      }
    }

    const raw = [];
    for (let cur = hit; cur !== -1; cur = parent[cur]) {
      raw.push({
        x: Math.min(width - 1, (cur % cw) * 4 + 2),
        y: Math.min(height - 1, Math.floor(cur / cw) * 4 + 2)
      });
    }
    raw.reverse();
    if (raw.length > 0) raw[0] = { x: start.x, y: start.y };

    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < raw.length - 1; i++) {
        raw[i].x = 0.25 * raw[i - 1].x + 0.5 * raw[i].x + 0.25 * raw[i + 1].x;
        raw[i].y = 0.25 * raw[i - 1].y + 0.5 * raw[i].y + 0.25 * raw[i + 1].y;
      }
    }
    const bent = [];
    for (let i = 0; i < raw.length; i++) {
      const prev = raw[Math.max(0, i - 1)];
      const next = raw[Math.min(raw.length - 1, i + 1)];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const len = Math.max(1, Math.hypot(tx, ty));
      const nx = -ty / len;
      const ny = tx / len;
      const fade = Math.sin(Math.PI * (i / Math.max(1, raw.length - 1)));
      const sway = fade * 13 * Math.sin(i * 0.30);
      bent.push({
        x: clamp(raw[i].x + nx * sway, 3, width - 4),
        y: clamp(raw[i].y + ny * sway, 3, height - 4)
      });
    }
    return bent;
  }

  function carveLakes(engine, sites, seed) {
    const { width, height, bed, water } = engine;
    const within = (x, y) => x >= 2 && x < width - 2 && y >= 2 && y < height - 2;

    for (let idx = 0; idx < sites.length; idx++) {
      const site = sites[idx];
      const cx = clamp(Math.round(site.x), site.rx + 4, width - site.rx - 5);
      const cy = clamp(Math.round(site.y), site.ry + 4, height - site.ry - 5);
      const shape = (x, y) => {
        const wobble = 0.85 + 0.30 * noise(x * 0.09, y * 0.09, seed + idx * 17);
        return Math.hypot((x - cx) / site.rx, (y - cy) / site.ry) / wobble;
      };

      let sill = Infinity;
      for (let y = cy - site.ry - 6; y <= cy + site.ry + 6; y++) {
        for (let x = cx - site.rx - 6; x <= cx + site.rx + 6; x++) {
          if (!within(x, y)) continue;
          const d = shape(x, y);
          if (d >= 1.0 && d <= 1.18) sill = Math.min(sill, bed[y * width + x]);
        }
      }
      if (!Number.isFinite(sill)) continue;
      const surface = sill + 0.6;

      for (let y = cy - site.ry - 6; y <= cy + site.ry + 6; y++) {
        for (let x = cx - site.rx - 6; x <= cx + site.rx + 6; x++) {
          if (!within(x, y)) continue;
          const d = shape(x, y);
          if (d >= 1) continue;
          const i = y * width + x;
          const bowl = (1 - d * d) ** 1.2;
          const target = sill - site.depth * bowl;
          const blend = clamp((1 - d) / 0.45, 0, 1);
          const eased = blend * blend * (3 - 2 * blend);
          bed[i] = Math.min(bed[i], mix(bed[i], target, eased));
          water[i] = Math.max(water[i], surface - bed[i]);
        }
      }
    }
  }

  function buildWatershed(engine) {
    const model = landscapes.valley;
    if (model.gridWidth !== engine.width || model.gridHeight !== engine.height) {
      engine.allocate(model.gridWidth, model.gridHeight);
    }
    const { width, height, bed, water, east, south, sediment } = engine;
    const seed = engine.seed ?? model.seed;
    engine.source = [];
    engine.name = "valley";
    engine.cell = model.cell;
    engine.inflow = model.discharge;
    engine.rain = model.rain ?? 75;
    engine.roughness = model.roughness ?? 0.035;
    engine.season ??= "summer";
    engine.erosion ??= true;
    engine.time = 0;
    engine.outflow = 0;
    engine.waveSpeed = 6;
    east.fill(0);
    south.fill(0);
    sediment.fill(0);

    // 1. Swiss Amphitheater: towering alpine mountain range in the north/back,
    // descending through dramatic sculpted valleys into low rolling emerald hills in front
    // so EVERY river, waterfall, lake, and merge is 100% visible from the front camera!
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const u = x / (width - 1);
        const v = y / (height - 1);
        const warpX = u + 0.10 * (fbm(u * 2.8, v * 2.2, seed + 30) - 0.5);
        const warpY = v + 0.10 * (fbm(u * 2.8 + 5.2, v * 2.2 + 1.8, seed + 40) - 0.5);

        const ridge = ridged(warpX * 3.8, warpY * 2.2, seed);
        const massif = fbm(warpX * 2.8, warpY * 1.8, seed + 10);
        const detail = fbm(u * 14, v * 9, seed + 20);

        // Tall majestic Swiss Alps along the back (v -> 0), open low green foothills in front (v -> 1).
        const backBackdrop = Math.pow(clamp(1 - v * 1.08, 0, 1), 1.45);
        const westSlope = 52 * (1 - u) ** 1.1;
        const alpinePeaks = (185 * ridge + 70 * massif + 18 * detail) * (0.16 + 0.84 * backBackdrop);
        const frontHills = 24 * massif * clamp((v - 0.65) / 0.35, 0, 1);
        bed[y * width + x] = 8 + westSlope + alpinePeaks + frontHills;
      }
    }

    // 2. Main valley river across the open emerald foreground + 4 steep mountain rivers
    // tumbling straight down the front faces of the northern Swiss Alps!
    const outletY = Math.round(height * 0.72);
    engine.outletY = outletY;

    const inlets = [
      { x: Math.round(width * 0.04), y: Math.round(height * 0.56), label: "West", width: 9.0, depth: 2.8 },
      { x: Math.round(width * 0.16), y: Math.round(height * 0.10), label: "NW Peak", width: 6.4, depth: 2.2 },
      { x: Math.round(width * 0.38), y: Math.round(height * 0.08), label: "North", width: 6.4, depth: 2.2 },
      { x: Math.round(width * 0.60), y: Math.round(height * 0.09), label: "Alpine", width: 6.2, depth: 2.1 },
      { x: Math.round(width * 0.80), y: Math.round(height * 0.11), label: "NE Peak", width: 6.0, depth: 2.0 }
    ];
    engine.inlets = inlets;
    engine.sourceX = inlets[0].x;
    engine.sourceY = inlets[0].y;

    const paths = [];
    // Main river sweeps across the open valley from west to east in full view of the front camera.
    const mainPath = routeValleyPath(bed, width, height, inlets[0], [{ x: width - 2, y: outletY }]);
    paths.push({ points: mainPath, width: inlets[0].width, depth: inlets[0].depth, startZ: 88, endZ: 6 });

    // All 4 mountain rivers cascade steeply down from the high northern peaks into the main valley.
    const tribStartZ = [176, 188, 172, 158];
    for (let k = 1; k < inlets.length; k++) {
      const subPath = routeValleyPath(bed, width, height, inlets[k], mainPath);
      const joinPt = subPath[subPath.length - 1];
      const joinU = joinPt.x / (width - 1);
      const joinZ = mix(88, 6, joinU ** 0.95);
      paths.push({ points: subPath, width: inlets[k].width, depth: inlets[k].depth, startZ: tribStartZ[k - 1], endZ: joinZ });
    }

    // 3. Carve open, front-facing sculpted valleys with steep cascades & waterfalls.
    const distGrid = new Float32Array(width * height).fill(1e6);
    const floorGrid = new Float32Array(width * height).fill(0);
    const depthGrid = new Float32Array(width * height).fill(0);

    for (let pi = 0; pi < paths.length; pi++) {
      const p = paths[pi];
      const pts = p.points;
      const elev = new Float64Array(pts.length);
      for (let k = 0; k < pts.length; k++) {
        const t = k / Math.max(1, pts.length - 1);
        const fall1 = (pi === 0 ? 12 : 20) / (1 + Math.exp((t - 0.34) * 32));
        const fall2 = (pi === 0 ? 10 : 16) / (1 + Math.exp((t - 0.68) * 32));
        const target = mix(p.startZ, p.endZ, t ** 0.92) + fall1 + fall2 - (pi === 0 ? 11 : 18) * (1 - t);
        elev[k] = k > 0 ? Math.min(elev[k - 1] - 0.15, target) : target;
      }

      const margin = Math.ceil(p.width * 5.0);
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k].x, ay = pts[k].y;
        const bx = pts[k + 1].x, by = pts[k + 1].y;
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 0.7));
        for (let s = 0; s <= steps; s++) {
          const f = s / steps;
          const cx = mix(ax, bx, f);
          const cy = mix(ay, by, f);
          const cz = mix(elev[k], elev[k + 1], f);
          const x0 = Math.max(0, Math.floor(cx - margin));
          const x1 = Math.min(width - 1, Math.ceil(cx + margin));
          const y0 = Math.max(0, Math.floor(cy - margin));
          const y1 = Math.min(height - 1, Math.ceil(cy + margin));
          for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
              const normD = Math.hypot(x - cx, y - cy) / p.width;
              const idx = y * width + x;
              if (normD < distGrid[idx]) {
                distGrid[idx] = normD;
                floorGrid[idx] = cz;
                depthGrid[idx] = p.depth;
              }
            }
          }
        }
      }
    }

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const normD = distGrid[i];
        if (normD < 4.8) {
          const valleyWall = clamp((normD - 0.95) / 3.85, 0, 1);
          const smoothWall = valleyWall * valleyWall * (3 - 2 * valleyWall);
          const channelBowl = 2.4 * Math.min(1.6, normD * normD);
          bed[i] = mix(floorGrid[i] + channelBowl, Math.max(bed[i], floorGrid[i] + 5), smoothWall);
          water[i] = normD < 1.18 ? Math.max(0, depthGrid[i] * (1 - (normD / 1.18) ** 2)) : 0;
        } else {
          water[i] = 0;
        }
        for (const inlet of inlets) {
          if (Math.abs(x - inlet.x) <= 1.5 && Math.abs(y - inlet.y) <= 1.5) {
            engine.source.push(i);
            break;
          }
        }
        if (x === width - 1 && water[i] > 0.0001) {
          east[i] = 0.8 * water[i] * Math.sqrt(GRAVITY * water[i]);
        }
      }
    }

    // 4. Carve 7 bright turquoise Swiss lakes at the confluences and mountain benches.
    const pickSite = (path, frac, rx, ry, depth) => {
      const pt = path.points[clamp(Math.floor(path.points.length * frac), 2, path.points.length - 3)];
      return { x: pt.x, y: pt.y, rx, ry, depth };
    };
    const lakeSites = [
      pickSite(paths[0], 0.24, 30, 18, 6.0),
      pickSite(paths[0], 0.56, 36, 21, 6.5),
      pickSite(paths[0], 0.86, 32, 19, 6.0),
      pickSite(paths[1], 0.52, 18, 16, 4.8),
      pickSite(paths[2], 0.50, 18, 16, 4.8),
      pickSite(paths[3], 0.50, 18, 16, 4.8),
      pickSite(paths[4], 0.50, 18, 16, 4.8)
    ];
    carveLakes(engine, lakeSites, seed);
  }

  globalThis.RiverTerrain = { landscapes, buildWatershed, clamp, mix, grain, noise };
})();
