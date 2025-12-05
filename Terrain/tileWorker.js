// Tile rendering Web Worker
// This runs in parallel on a separate thread

// Inline Perlin noise implementation for the worker
class WorkerPerlinNoise {
    constructor(seed = 0) {
        this.seed = seed;
        this.p = new Uint8Array(512);
        this.initPermutation();
    }

    initPermutation() {
        const perm = new Uint8Array(256);
        for (let i = 0; i < 256; i++) perm[i] = i;

        let n = this.seed;
        for (let i = 255; i > 0; i--) {
            n = (n * 16807) % 2147483647;
            const j = n % (i + 1);
            [perm[i], perm[j]] = [perm[j], perm[i]];
        }

        for (let i = 0; i < 512; i++) {
            this.p[i] = perm[i & 255];
        }
    }

    fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }

    lerp(a, b, t) { return a + t * (b - a); }

    grad(hash, x, y) {
        const h = hash & 7;
        const u = h < 4 ? x : y;
        const v = h < 4 ? y : x;
        return ((h & 1) ? -u : u) + ((h & 2) ? -2 * v : 2 * v);
    }

    // Helper to get positive modulo (handles negative numbers correctly)
    mod(n, m) {
        return ((n % m) + m) % m;
    }

    noise2D(x, y) {
        // Use floor for grid cell, keeping fractional part for interpolation
        const xi = Math.floor(x);
        const yi = Math.floor(y);

        // Get positive indices in permutation table
        const X = this.mod(xi, 256);
        const Y = this.mod(yi, 256);

        // Fractional position within cell
        const xf = x - xi;
        const yf = y - yi;

        const u = this.fade(xf);
        const v = this.fade(yf);

        const A = this.p[X] + Y;
        const B = this.p[(X + 1) & 255] + Y;

        return this.lerp(
            this.lerp(this.grad(this.p[A & 511], xf, yf), this.grad(this.p[B & 511], xf - 1, yf), u),
            this.lerp(this.grad(this.p[(A + 1) & 511], xf, yf - 1), this.grad(this.p[(B + 1) & 511], xf - 1, yf - 1), u),
            v
        ) * 0.5;
    }

    fbm(x, y, octaves = 4) {
        let value = 0, amplitude = 1, frequency = 1, max = 0;
        for (let i = 0; i < octaves; i++) {
            value += this.noise2D(x * frequency, y * frequency) * amplitude;
            max += amplitude;
            amplitude *= 0.5;
            frequency *= 2;
        }
        return value / max;
    }

    warpedNoise(x, y, warpAmount = 0.5, octaves = 4) {
        const warpX = this.fbm(x + 5.3, y + 1.7, octaves) * warpAmount;
        const warpY = this.fbm(x + 8.1, y + 2.9, octaves) * warpAmount;
        return this.fbm(x + warpX, y + warpY, octaves);
    }

    ridgedNoise(x, y, octaves = 4) {
        let value = 0, amplitude = 1, frequency = 1, max = 0;
        for (let i = 0; i < octaves; i++) {
            let n = this.noise2D(x * frequency, y * frequency);
            n = 1 - Math.abs(n);
            n = n * n;
            value += n * amplitude;
            max += amplitude;
            amplitude *= 0.5;
            frequency *= 2;
        }
        return value / max * 2 - 1;
    }

    billowyNoise(x, y, octaves = 4) {
        let value = 0, amplitude = 1, frequency = 1, max = 0;
        for (let i = 0; i < octaves; i++) {
            value += Math.abs(this.noise2D(x * frequency, y * frequency)) * amplitude;
            max += amplitude;
            amplitude *= 0.5;
            frequency *= 2;
        }
        return value / max * 2 - 1;
    }

    voronoiNoise(x, y) {
        const ix = Math.floor(x);
        const iy = Math.floor(y);
        let minDist = 1000;

        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                const cx = ix + dx;
                const cy = iy + dy;
                // Use mod helper for proper large coordinate handling
                const hashX = this.mod(cx, 256);
                const hashY = this.mod(cy, 256);
                const hash = this.p[(hashX & 255) + this.p[hashY & 255]];
                const px = cx + (hash / 255);
                const py = cy + (this.p[hash] / 255);
                const dist = Math.sqrt((x - px) ** 2 + (y - py) ** 2);
                minDist = Math.min(minDist, dist);
            }
        }
        return minDist * 2 - 1;
    }
}

// Biome definitions
const BIOMES = {
    DEEP_OCEAN: { color: [20, 45, 80] },
    OCEAN: { color: [35, 75, 120] },
    COASTAL: { color: [50, 110, 150] },
    REEF: { color: [60, 130, 160] },
    BEACH: { color: [210, 190, 150] },
    SUBTROPICAL_DESERT: { color: [210, 180, 130] },
    TEMPERATE_DESERT: { color: [190, 170, 120] },
    COLD_DESERT: { color: [160, 160, 150] },
    SAVANNA: { color: [170, 160, 80] },
    DRY_GRASSLAND: { color: [150, 160, 70] },
    GRASSLAND: { color: [100, 140, 60] },
    SHRUBLAND: { color: [120, 130, 70] },
    TEMPERATE_FOREST: { color: [60, 100, 50] },
    TROPICAL_FOREST: { color: [45, 90, 40] },
    RAINFOREST: { color: [30, 70, 30] },
    BOREAL_FOREST: { color: [50, 80, 60] },
    TAIGA: { color: [60, 80, 60] },
    TUNDRA: { color: [140, 150, 140] },
    BARE: { color: [110, 110, 110] },
    SCORCHED: { color: [90, 80, 70] },
    MOUNTAIN: { color: [80, 80, 80] },
    SNOW: { color: [245, 250, 255] },
    ICE: { color: [210, 230, 245] }
};

// Noise generators (initialized on first message with seed)
let elevationNoise, moistureNoise, temperatureNoise, detailNoise, riverNoise;
let initialized = false;
const SCALE = 0.004;

function initNoise(seed) {
    elevationNoise = new WorkerPerlinNoise(seed);
    moistureNoise = new WorkerPerlinNoise(seed * 7 + 1000);
    temperatureNoise = new WorkerPerlinNoise(seed * 13 + 2000);
    detailNoise = new WorkerPerlinNoise(seed * 19 + 3000);
    riverNoise = new WorkerPerlinNoise(seed * 29 + 5000);
    initialized = true;
}

function getElevation(x, y, width, height) {
    const nx = x * SCALE;
    const ny = y * SCALE;

    // Base continental shapes - use FBM for more natural landmasses
    let continents = elevationNoise.fbm(nx * 0.6, ny * 0.6, 6);

    // Add warped noise for variety, but with less influence to avoid "bubbles"
    const continents2 = elevationNoise.warpedNoise(nx * 1.0, ny * 1.0, 0.5, 4);
    continents = continents * 0.7 + continents2 * 0.3;

    const oceanLevel = 0.15;
    // Reduced jaggedness for smoother coasts
    const coastJagged1 = detailNoise.fbm(nx * 15, ny * 15, 4) * 0.02;
    const coastJagged2 = detailNoise.noise2D(nx * 25, ny * 25) * 0.01;
    const coastJagged3 = detailNoise.noise2D(nx * 50, ny * 50) * 0.005;
    const jaggedDetail = coastJagged1 + coastJagged2 + coastJagged3;

    const ridges = elevationNoise.ridgedNoise(nx * 2.5, ny * 2.5, 5) * 0.15;

    // Voronoi for interesting coastal features (bays, peninsulas)
    // Reduced influence to prevent "bubbled" look
    const voronoi = elevationNoise.voronoiNoise(nx * 4, ny * 4) * 0.05;

    let elevation = continents + jaggedDetail + voronoi;

    if (elevation > oceanLevel + 0.1) {
        elevation += Math.max(0, ridges);
    }

    // River generation
    // Use ridged noise but inverted to create channels
    let rivers = riverNoise.ridgedNoise(nx * 1.2, ny * 1.2, 4);
    // Sharpen the rivers
    rivers = Math.pow(Math.abs(rivers), 10); // Higher power = narrower rivers

    // Only apply rivers on land
    if (elevation > oceanLevel) {
        // Subtract river depth from elevation
        elevation -= rivers * 0.15;
    }

    const fineDetail = detailNoise.fbm(nx * 8, ny * 8, 3) * 0.01;
    elevation += fineDetail;

    const microDetail = detailNoise.noise2D(nx * 40, ny * 40) * 0.005;
    elevation += microDetail;

    elevation = (elevation + 1) / 2;
    // Higher multiplier = more land (must match script.js)
    elevation = elevation * 0.82;

    return Math.max(0, Math.min(1, elevation));
}

function getMoisture(x, y, width, height, elevation) {
    const nx = x * SCALE;
    const ny = y * SCALE;

    let moisture = moistureNoise.warpedNoise(nx * 1.5, ny * 1.5, 0.4);
    moisture += moistureNoise.billowyNoise(nx * 3, ny * 3) * 0.3;

    if (elevation > 0.6) {
        moisture -= (elevation - 0.6) * 0.5;
    }
    if (elevation > 0.35 && elevation < 0.55) {
        moisture += 0.15;
    }

    moisture = (moisture + 1) / 2;
    return Math.max(0, Math.min(1, moisture));
}

function getTemperature(x, y, width, height, elevation) {
    const nx = x * SCALE;
    const ny = y * SCALE;

    // Use large-scale noise for temperature zones (like climate bands)
    // This creates natural-feeling temperature variation without fixed boundaries
    let temperature = temperatureNoise.warpedNoise(nx * 0.3, ny * 0.3, 0.4, 4);

    // Add medium-scale variation for regional climate differences
    temperature += temperatureNoise.fbm(nx * 0.8, ny * 0.8, 3) * 0.3;

    // Normalize to 0-1 range
    temperature = (temperature + 1) / 2;

    // Altitude affects temperature (higher = colder)
    if (elevation > 0.45) {
        temperature -= (elevation - 0.45) * 0.8;
    }

    // Add fine noise variation for local climate effects
    temperature += temperatureNoise.noise2D(nx * 4, ny * 4) * 0.08;

    return Math.max(0, Math.min(1, temperature));
}

function getBiome(elevation, moisture, temperature) {
    if (elevation < 0.25) return BIOMES.DEEP_OCEAN;
    if (elevation < 0.32) return BIOMES.OCEAN;
    if (elevation < 0.38) return temperature > 0.6 ? BIOMES.REEF : BIOMES.COASTAL;
    if (elevation < 0.42) return BIOMES.BEACH;
    if (elevation > 0.88) return BIOMES.SNOW;
    if (elevation > 0.82) return temperature < 0.3 ? BIOMES.ICE : BIOMES.SNOW;
    if (elevation > 0.75) return BIOMES.BARE;
    if (elevation > 0.68) return BIOMES.MOUNTAIN;

    if (temperature < 0.15) {
        if (moisture < 0.25) return BIOMES.SCORCHED;
        if (moisture < 0.5) return BIOMES.TUNDRA;
        return BIOMES.ICE;
    }
    if (temperature < 0.35) {
        if (moisture < 0.2) return BIOMES.COLD_DESERT;
        if (moisture < 0.4) return BIOMES.TUNDRA;
        if (moisture < 0.65) return BIOMES.TAIGA;
        return BIOMES.BOREAL_FOREST;
    }
    if (temperature < 0.6) {
        if (moisture < 0.15) return BIOMES.TEMPERATE_DESERT;
        if (moisture < 0.3) return BIOMES.SHRUBLAND;
        if (moisture < 0.5) return BIOMES.DRY_GRASSLAND;
        if (moisture < 0.7) return BIOMES.GRASSLAND;
        return BIOMES.TEMPERATE_FOREST;
    }
    if (temperature < 0.8) {
        if (moisture < 0.15) return BIOMES.SUBTROPICAL_DESERT;
        if (moisture < 0.35) return BIOMES.SAVANNA;
        if (moisture < 0.55) return BIOMES.GRASSLAND;
        if (moisture < 0.75) return BIOMES.TROPICAL_FOREST;
        return BIOMES.RAINFOREST;
    }
    if (moisture < 0.1) return BIOMES.SUBTROPICAL_DESERT;
    if (moisture < 0.3) return BIOMES.SAVANNA;
    if (moisture < 0.5) return BIOMES.TROPICAL_FOREST;
    return BIOMES.RAINFOREST;
}

function applyColorVariation(baseColor, worldX, worldY, elevation, moisture) {
    // Use world coordinates scaled appropriately for noise sampling
    // This ensures the same world position always has the same color variation
    // Must match the scaling in script.js WorldMap.applyColorVariation
    const nx = worldX * SCALE;
    const ny = worldY * SCALE;

    const detail = detailNoise.noise2D(nx * 12, ny * 12);
    const microDetail = detailNoise.noise2D(nx * 50, ny * 50);
    const slopeVariation = detail * 15;
    const hueShift = microDetail * 8;
    const elevationShade = (elevation - 0.5) * 20;

    return [
        Math.max(0, Math.min(255, baseColor[0] + slopeVariation + hueShift + elevationShade)),
        Math.max(0, Math.min(255, baseColor[1] + slopeVariation + elevationShade)),
        Math.max(0, Math.min(255, baseColor[2] + slopeVariation - hueShift + elevationShade))
    ];
}

// Handle messages from main thread
self.onmessage = function (e) {
    const { type, tile, viewState, worldSize, seed } = e.data;

    if (!initialized && seed !== undefined) {
        initNoise(seed);
    }

    if (type === 'renderTile') {
        const { tileX, tileY, startX, startY, endX, endY, tileIndex } = tile;
        const { centerX, centerY, zoom, canvasWidth, canvasHeight } = viewState;
        const { WORLD_WIDTH, WORLD_HEIGHT } = worldSize;

        const tileWidth = endX - startX;
        const tileHeight = endY - startY;
        const halfScreenWidth = canvasWidth / 2;
        const halfScreenHeight = canvasHeight / 2;

        const pixels = new Uint8ClampedArray(tileWidth * tileHeight * 4);

        for (let py = 0; py < tileHeight; py++) {
            for (let px = 0; px < tileWidth; px++) {
                const screenX = startX + px;
                const screenY = startY + py;
                const worldX = centerX + (screenX - halfScreenWidth) / zoom;
                const worldY = centerY + (screenY - halfScreenHeight) / zoom;

                const elevation = getElevation(worldX, worldY, WORLD_WIDTH, WORLD_HEIGHT);
                const moisture = getMoisture(worldX, worldY, WORLD_WIDTH, WORLD_HEIGHT, elevation);
                const temperature = getTemperature(worldX, worldY, WORLD_WIDTH, WORLD_HEIGHT, elevation);

                const biome = getBiome(elevation, moisture, temperature);
                const color = applyColorVariation(biome.color, worldX, worldY, elevation, moisture);

                const idx = (py * tileWidth + px) * 4;
                pixels[idx] = color[0];
                pixels[idx + 1] = color[1];
                pixels[idx + 2] = color[2];
                pixels[idx + 3] = 255;
            }
        }

        // Send rendered tile back
        self.postMessage({
            type: 'tileComplete',
            tileIndex,
            startX,
            startY,
            tileWidth,
            tileHeight,
            pixels
        }, [pixels.buffer]); // Transfer buffer for performance
    }
};
