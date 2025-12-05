/**
 * 2D World Map Game
 * Fullscreen map with realistic biome generation
 */

// Constant seed for reproducible world generation
const WORLD_SEED = 42;

class WorldMap {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');

        // Initialize noise generators
        this.elevationNoise = new PerlinNoise(WORLD_SEED);
        this.moistureNoise = new PerlinNoise(WORLD_SEED * 7 + 1000);
        this.temperatureNoise = new PerlinNoise(WORLD_SEED * 13 + 2000);
        this.detailNoise = new PerlinNoise(WORLD_SEED * 19 + 3000);
        this.biomeNoise = new PerlinNoise(WORLD_SEED * 23 + 4000);
        this.riverNoise = new PerlinNoise(WORLD_SEED * 29 + 5000);

        // Map scale for Perlin noise
        this.scale = 0.004;

        // Biome definitions with realistic colors
        this.biomes = {
            DEEP_OCEAN: { color: [20, 45, 80], name: 'Deep Ocean' },
            OCEAN: { color: [35, 75, 120], name: 'Ocean' },
            COASTAL: { color: [50, 110, 150], name: 'Coastal Water' },
            REEF: { color: [60, 130, 160], name: 'Coral Reef' },
            BEACH: { color: [210, 190, 150], name: 'Beach' },
            SUBTROPICAL_DESERT: { color: [210, 180, 130], name: 'Subtropical Desert' },
            TEMPERATE_DESERT: { color: [190, 170, 120], name: 'Temperate Desert' },
            COLD_DESERT: { color: [160, 160, 150], name: 'Cold Desert' },
            SAVANNA: { color: [170, 160, 80], name: 'Savanna' },
            DRY_GRASSLAND: { color: [150, 160, 70], name: 'Dry Grassland' },
            GRASSLAND: { color: [100, 140, 60], name: 'Grassland' },
            SHRUBLAND: { color: [120, 130, 70], name: 'Shrubland' },
            TEMPERATE_FOREST: { color: [60, 100, 50], name: 'Temperate Forest' },
            TROPICAL_FOREST: { color: [45, 90, 40], name: 'Tropical Forest' },
            RAINFOREST: { color: [30, 70, 30], name: 'Rainforest' },
            BOREAL_FOREST: { color: [50, 80, 60], name: 'Boreal Forest' },
            TAIGA: { color: [60, 80, 60], name: 'Taiga' },
            TUNDRA: { color: [140, 150, 140], name: 'Tundra' },
            BARE: { color: [110, 110, 110], name: 'Bare Rock' },
            SCORCHED: { color: [90, 80, 70], name: 'Scorched' },
            MOUNTAIN: { color: [80, 80, 80], name: 'Mountain' },
            SNOW: { color: [245, 250, 255], name: 'Snow' },
            ICE: { color: [210, 230, 245], name: 'Ice' }
        };

        // Cache for generated map data
        this.mapData = null;
    }

    // Multi-layered elevation for realistic terrain with oceans, jagged coasts, and rivers
    getElevation(x, y, width, height) {
        const nx = x * this.scale;
        const ny = y * this.scale;

        // Base continental shapes with domain warping for organic forms
        let continents = this.elevationNoise.warpedNoise(nx * 0.8, ny * 0.8, 0.7, 5);

        // Add secondary continental layer for more interesting shapes
        const continents2 = this.elevationNoise.fbm(nx * 1.2 + 100, ny * 1.2 + 100, 4);
        continents = continents * 0.6 + continents2 * 0.4;

        // Create ocean threshold - values below this become ocean
        // This creates distinct land masses with oceans between them
        const oceanLevel = 0.1;

        // Jagged coastline detail using high-frequency noise (reduced for smoother coasts)
        // Jagged coastline detail using high-frequency noise (reduced for smoother coasts)
        const coastJagged1 = this.detailNoise.fbm(nx * 15, ny * 15, 4) * 0.02;
        const coastJagged2 = this.detailNoise.noise2D(nx * 25, ny * 25) * 0.01;
        const coastJagged3 = this.detailNoise.noise2D(nx * 50, ny * 50) * 0.005;
        const jaggedDetail = coastJagged1 + coastJagged2 + coastJagged3;

        // Add ridged noise for mountain ranges on land
        const ridges = this.elevationNoise.ridgedNoise(nx * 2.5, ny * 2.5, 5) * 0.15;

        // Voronoi for interesting coastal features (bays, peninsulas)
        const voronoi = this.elevationNoise.voronoiNoise(nx * 6, ny * 6) * 0.1;

        // Combine all layers
        let elevation = continents + jaggedDetail + voronoi;

        // Add mountains only on higher elevations (land)
        if (elevation > oceanLevel + 0.1) {
            elevation += Math.max(0, ridges);
        }

        // River generation
        // Use ridged noise but inverted to create channels
        let rivers = this.riverNoise.ridgedNoise(nx * 1.2, ny * 1.2, 4);
        // Sharpen the rivers
        rivers = Math.pow(Math.abs(rivers), 10); // Higher power = narrower rivers

        // Only apply rivers on land
        if (elevation > oceanLevel) {
            // Subtract river depth from elevation
            elevation -= rivers * 0.15;
        }

        // Fine terrain detail
        const fineDetail = this.detailNoise.fbm(nx * 8, ny * 8, 3) * 0.01;
        elevation += fineDetail;

        // Add very fine noise for extra coastline irregularity
        const microDetail = this.detailNoise.noise2D(nx * 40, ny * 40) * 0.005;
        elevation += microDetail;

        // Normalize to 0-1 range with ocean level consideration
        elevation = (elevation + 1) / 2;

        // Adjust to create balanced ocean/land ratio
        // Higher multiplier = more land, lower = more ocean
        elevation = elevation * 0.82;

        return Math.max(0, Math.min(1, elevation));
    }

    // Enhanced moisture with realistic patterns
    getMoisture(x, y, width, height, elevation) {
        const nx = x * this.scale;
        const ny = y * this.scale;

        // Base moisture
        let moisture = this.moistureNoise.warpedNoise(nx * 1.5, ny * 1.5, 0.4);

        // Add billowy noise for cloud-like patterns
        moisture += this.moistureNoise.billowyNoise(nx * 3, ny * 3) * 0.3;

        // Reduce moisture at high elevations (rain shadow)
        if (elevation > 0.6) {
            moisture -= (elevation - 0.6) * 0.5;
        }

        // Increase moisture near coasts
        if (elevation > 0.35 && elevation < 0.55) {
            moisture += 0.15;
        }

        moisture = (moisture + 1) / 2;
        return Math.max(0, Math.min(1, moisture));
    }

    // Noise-based temperature with smooth variation (works for infinite world)
    getTemperature(x, y, width, height, elevation) {
        const nx = x * this.scale;
        const ny = y * this.scale;

        // Use large-scale noise for temperature zones (like climate bands)
        // This creates natural-feeling temperature variation without fixed boundaries
        let temperature = this.temperatureNoise.warpedNoise(nx * 0.3, ny * 0.3, 0.4, 4);

        // Add medium-scale variation for regional climate differences
        temperature += this.temperatureNoise.fbm(nx * 0.8, ny * 0.8, 3) * 0.3;

        // Normalize to 0-1 range
        temperature = (temperature + 1) / 2;

        // Altitude affects temperature (higher = colder)
        if (elevation > 0.45) {
            temperature -= (elevation - 0.45) * 0.8;
        }

        // Add fine noise variation for local climate effects
        temperature += this.temperatureNoise.noise2D(nx * 4, ny * 4) * 0.08;

        return Math.max(0, Math.min(1, temperature));
    }

    // Sophisticated biome determination
    getBiome(elevation, moisture, temperature) {
        // Water biomes
        if (elevation < 0.25) {
            return this.biomes.DEEP_OCEAN;
        }
        if (elevation < 0.32) {
            return this.biomes.OCEAN;
        }
        if (elevation < 0.38) {
            return temperature > 0.6 ? this.biomes.REEF : this.biomes.COASTAL;
        }

        // Beach zone
        if (elevation < 0.42) {
            return this.biomes.BEACH;
        }

        // Mountain and high elevation
        if (elevation > 0.88) {
            return this.biomes.SNOW;
        }
        if (elevation > 0.82) {
            return temperature < 0.3 ? this.biomes.ICE : this.biomes.SNOW;
        }
        if (elevation > 0.75) {
            return this.biomes.BARE;
        }
        if (elevation > 0.68) {
            return this.biomes.MOUNTAIN;
        }

        // Arctic/Cold (temperature < 0.2)
        if (temperature < 0.15) {
            if (moisture < 0.25) return this.biomes.SCORCHED;
            if (moisture < 0.5) return this.biomes.TUNDRA;
            return this.biomes.ICE;
        }

        // Cold (0.15-0.35)
        if (temperature < 0.35) {
            if (moisture < 0.2) return this.biomes.COLD_DESERT;
            if (moisture < 0.4) return this.biomes.TUNDRA;
            if (moisture < 0.65) return this.biomes.TAIGA;
            return this.biomes.BOREAL_FOREST;
        }

        // Temperate (0.35-0.6)
        if (temperature < 0.6) {
            if (moisture < 0.15) return this.biomes.TEMPERATE_DESERT;
            if (moisture < 0.3) return this.biomes.SHRUBLAND;
            if (moisture < 0.5) return this.biomes.DRY_GRASSLAND;
            if (moisture < 0.7) return this.biomes.GRASSLAND;
            return this.biomes.TEMPERATE_FOREST;
        }

        // Warm (0.6-0.8)
        if (temperature < 0.8) {
            if (moisture < 0.15) return this.biomes.SUBTROPICAL_DESERT;
            if (moisture < 0.35) return this.biomes.SAVANNA;
            if (moisture < 0.55) return this.biomes.GRASSLAND;
            if (moisture < 0.75) return this.biomes.TROPICAL_FOREST;
            return this.biomes.RAINFOREST;
        }

        // Hot/Tropical
        if (moisture < 0.1) return this.biomes.SUBTROPICAL_DESERT;
        if (moisture < 0.3) return this.biomes.SAVANNA;
        if (moisture < 0.5) return this.biomes.TROPICAL_FOREST;
        return this.biomes.RAINFOREST;
    }

    // Add realistic color variation (uses world coordinates for consistency)
    applyColorVariation(baseColor, worldX, worldY, elevation, moisture) {
        // Use world coordinates scaled appropriately for noise sampling
        // This ensures the same world position always has the same color variation
        const nx = worldX * this.scale;
        const ny = worldY * this.scale;

        const detail = this.detailNoise.noise2D(nx * 12, ny * 12);
        const microDetail = this.detailNoise.noise2D(nx * 50, ny * 50);

        // Lighting based on slope
        const slopeVariation = detail * 15;

        // Subtle hue variation
        const hueShift = microDetail * 8;

        // Elevation shading
        const elevationShade = (elevation - 0.5) * 20;

        return [
            Math.max(0, Math.min(255, baseColor[0] + slopeVariation + hueShift + elevationShade)),
            Math.max(0, Math.min(255, baseColor[1] + slopeVariation + elevationShade)),
            Math.max(0, Math.min(255, baseColor[2] + slopeVariation - hueShift + elevationShade))
        ];
    }

    // Generate the world map
    async generate() {
        const width = this.canvas.width;
        const height = this.canvas.height;

        const imageData = this.ctx.createImageData(width, height);
        const data = imageData.data;

        // Store map data for game use
        this.mapData = {
            width,
            height,
            elevation: new Float32Array(width * height),
            moisture: new Float32Array(width * height),
            temperature: new Float32Array(width * height)
        };

        // Generate in chunks for progress updates
        const chunkSize = 50;

        for (let startY = 0; startY < height; startY += chunkSize) {
            const endY = Math.min(startY + chunkSize, height);

            for (let y = startY; y < endY; y++) {
                for (let x = 0; x < width; x++) {
                    const elevation = this.getElevation(x, y, width, height);
                    const moisture = this.getMoisture(x, y, width, height, elevation);
                    const temperature = this.getTemperature(x, y, width, height, elevation);

                    // Store data
                    const idx = y * width + x;
                    this.mapData.elevation[idx] = elevation;
                    this.mapData.moisture[idx] = moisture;
                    this.mapData.temperature[idx] = temperature;

                    // Get biome and color
                    const biome = this.getBiome(elevation, moisture, temperature);
                    const color = this.applyColorVariation(biome.color, x, y, elevation, moisture);

                    const pixelIdx = idx * 4;
                    data[pixelIdx] = color[0];
                    data[pixelIdx + 1] = color[1];
                    data[pixelIdx + 2] = color[2];
                    data[pixelIdx + 3] = 255;
                }
            }

            // Yield to allow UI updates
            await new Promise(resolve => setTimeout(resolve, 0));
        }

        this.ctx.putImageData(imageData, 0, 0);

        // Apply post-processing
        this.applyShading(width, height);
    }

    // Enhanced terrain shading
    applyShading(width, height) {
        const imageData = this.ctx.getImageData(0, 0, width, height);
        const data = imageData.data;

        // Light direction (top-left)
        const lightX = -1;
        const lightY = -1;
        const lightMag = Math.sqrt(2);

        for (let y = 1; y < height - 1; y++) {
            for (let x = 1; x < width - 1; x++) {
                const idx = y * width + x;

                const elevation = this.mapData.elevation[idx];
                const eRight = this.mapData.elevation[idx + 1];
                const eDown = this.mapData.elevation[idx + width];

                // Calculate normal
                const dx = (elevation - eRight) * 2;
                const dy = (elevation - eDown) * 2;

                // Dot product with light direction
                const shade = (dx * lightX + dy * lightY) / lightMag * 40;

                const pixelIdx = idx * 4;
                data[pixelIdx] = Math.max(0, Math.min(255, data[pixelIdx] + shade));
                data[pixelIdx + 1] = Math.max(0, Math.min(255, data[pixelIdx + 1] + shade));
                data[pixelIdx + 2] = Math.max(0, Math.min(255, data[pixelIdx + 2] + shade));
            }
        }

        this.ctx.putImageData(imageData, 0, 0);
    }

    // Get biome at coordinates (for game logic)
    getBiomeAt(x, y) {
        if (!this.mapData) return null;
        const idx = Math.floor(y) * this.mapData.width + Math.floor(x);
        const e = this.mapData.elevation[idx];
        const m = this.mapData.moisture[idx];
        const t = this.mapData.temperature[idx];
        return this.getBiome(e, m, t);
    }

    // Get elevation at coordinates (for game logic)
    getElevationAt(x, y) {
        if (!this.mapData) return 0;
        const idx = Math.floor(y) * this.mapData.width + Math.floor(x);
        return this.mapData.elevation[idx];
    }
}

// Initialize the game
document.addEventListener('DOMContentLoaded', async () => {
    const canvas = document.getElementById('mapCanvas');
    const loading = document.getElementById('loading');
    const coordinates = document.getElementById('coordinates');

    // Elevation range in meters
    const MAX_ELEVATION_METERS = 4000;  // High mountains
    const MIN_ELEVATION_METERS = -1000; // Deep ocean
    // Sea level threshold (from getBiome logic)
    const SEA_LEVEL = 0.38;

    // World size (virtual world dimensions)
    const WORLD_WIDTH = 2000;
    const WORLD_HEIGHT = 1500;

    // Zoom and pan state (in world coordinates)
    let zoom = 1;
    let centerX = WORLD_WIDTH / 2;
    let centerY = WORLD_HEIGHT / 2;
    let isDragging = false;
    let lastMouseX = 0;
    let lastMouseY = 0;

    const MIN_ZOOM = 0.5;
    const MAX_ZOOM = 20;
    const ZOOM_SENSITIVITY = 0.001;

    // Render state
    let renderTimeoutId = null;
    const RENDER_DEBOUNCE = 50; // ms to debounce rapid interactions

    // WebGPU renderer (if available)
    let gpuRenderer = null;
    let useWebGPU = false;

    // Set canvas to fullscreen
    function resizeCanvas() {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        // Notify GPU renderer of resize
        if (gpuRenderer) {
            gpuRenderer.handleResize();
        }
    }

    // Initialize WebGPU if available
    async function initWebGPU() {
        if (typeof WebGPURenderer === 'undefined') {
            console.log('WebGPU renderer not loaded, using Canvas 2D fallback');
            return false;
        }

        const supported = await WebGPURenderer.isSupported();
        if (!supported) {
            console.log('WebGPU not supported, using Canvas 2D fallback');
            return false;
        }

        try {
            gpuRenderer = new WebGPURenderer(canvas);
            await gpuRenderer.init();
            gpuRenderer.handleResize();
            useWebGPU = true;
            console.log('WebGPU initialized - GPU accelerated rendering enabled!');
            return true;
        } catch (e) {
            console.error('WebGPU init failed:', e);
            console.log('Falling back to Canvas 2D rendering');
            return false;
        }
    }

    // Try to initialize WebGPU first
    await initWebGPU();

    resizeCanvas();

    // Create world (used for coordinate info and as fallback)
    const world = new WorldMap(canvas);

    // Hide loading screen
    loading.classList.add('hidden');

    // Convert screen coordinates to world coordinates
    function screenToWorld(screenX, screenY) {
        const worldX = centerX + (screenX - canvas.width / 2) / zoom;
        const worldY = centerY + (screenY - canvas.height / 2) / zoom;
        return { x: worldX, y: worldY };
    }

    // Convert elevation to meters (-1000m to +4000m)
    // Sea level is at 0.38 - below this is water (negative meters), above is land (positive meters)
    function elevationToMeters(elevation) {
        if (elevation < SEA_LEVEL) {
            // Below sea level: 0 to SEA_LEVEL maps to -1000m to 0m
            // Lower elevation = deeper water = more negative
            const normalizedDepth = (SEA_LEVEL - elevation) / SEA_LEVEL;
            return -Math.round(normalizedDepth * Math.abs(MIN_ELEVATION_METERS));
        } else {
            // Above sea level: SEA_LEVEL to 0.82 (max generated elevation) maps to 0m to +4000m
            // Note: Max elevation is scaled by 0.82 in getElevation to increase ocean coverage
            const MAX_GEN_ELEVATION = 0.82;
            const normalizedHeight = (elevation - SEA_LEVEL) / (MAX_GEN_ELEVATION - SEA_LEVEL);
            return Math.round(normalizedHeight * MAX_ELEVATION_METERS);
        }
    }



    // Parallel tile rendering using Web Workers
    let fullRenderState = null;
    const TILE_SIZE = 64;
    const NUM_WORKERS = navigator.hardwareConcurrency || 4; // Use available CPU cores
    let workers = [];
    let workersReady = false;

    // Initialize Web Workers
    function initWorkers() {
        if (workers.length > 0) return;

        for (let i = 0; i < NUM_WORKERS; i++) {
            const worker = new Worker('tileWorker.js');
            worker.onmessage = handleWorkerMessage;
            worker.postMessage({ seed: WORLD_SEED }); // Initialize with seed
            workers.push(worker);
        }
        workersReady = true;
    }

    // Handle completed tiles from workers
    function handleWorkerMessage(e) {
        if (!fullRenderState || fullRenderState.cancelled) return;

        const { type, tileIndex, startX, startY, tileWidth, tileHeight, pixels } = e.data;

        if (type === 'tileComplete') {
            // Draw the completed tile
            const imageData = new ImageData(new Uint8ClampedArray(pixels), tileWidth, tileHeight);
            fullRenderState.ctx.putImageData(imageData, startX, startY);
            fullRenderState.completedTiles++;

            // Dispatch next tile if available
            dispatchNextTile();

            // Check if all done
            if (fullRenderState.completedTiles >= fullRenderState.totalTiles) {
                // Apply shading
                applyViewportShadingParallel();
            }
        }
    }

    // Dispatch a tile to an available worker
    function dispatchNextTile() {
        if (!fullRenderState || fullRenderState.cancelled) return;
        if (fullRenderState.nextTileIndex >= fullRenderState.totalTiles) return;

        const state = fullRenderState;
        const tile = state.tileOrder[state.nextTileIndex];
        state.nextTileIndex++;

        const startX = tile.x * TILE_SIZE;
        const startY = tile.y * TILE_SIZE;
        const endX = Math.min(startX + TILE_SIZE, state.width);
        const endY = Math.min(startY + TILE_SIZE, state.height);

        // Round-robin worker selection
        const workerIndex = state.nextTileIndex % workers.length;
        workers[workerIndex].postMessage({
            type: 'renderTile',
            tile: {
                tileX: tile.x,
                tileY: tile.y,
                startX,
                startY,
                endX,
                endY,
                tileIndex: state.nextTileIndex - 1
            },
            viewState: {
                centerX: state.centerX,
                centerY: state.centerY,
                zoom: state.zoom,
                canvasWidth: state.width,
                canvasHeight: state.height
            },
            worldSize: {
                WORLD_WIDTH,
                WORLD_HEIGHT
            },
            seed: WORLD_SEED
        });
    }

    // Generate tile order from center outward
    function generateCenterOutTileOrder(tilesX, tilesY) {
        const centerTileX = Math.floor(tilesX / 2);
        const centerTileY = Math.floor(tilesY / 2);

        const tiles = [];
        for (let y = 0; y < tilesY; y++) {
            for (let x = 0; x < tilesX; x++) {
                const dx = x - centerTileX;
                const dy = y - centerTileY;
                const distance = Math.sqrt(dx * dx + dy * dy);
                tiles.push({ x, y, distance });
            }
        }

        tiles.sort((a, b) => a.distance - b.distance);
        return tiles;
    }

    function startFullRender() {
        initWorkers();

        const ctx = world.ctx;
        const width = canvas.width;
        const height = canvas.height;

        const tilesX = Math.ceil(width / TILE_SIZE);
        const tilesY = Math.ceil(height / TILE_SIZE);
        const tileOrder = generateCenterOutTileOrder(tilesX, tilesY);

        fullRenderState = {
            ctx,
            width,
            height,
            tileOrder,
            nextTileIndex: 0,
            completedTiles: 0,
            totalTiles: tileOrder.length,
            tilesX,
            tilesY,
            centerX: centerX,
            centerY: centerY,
            zoom: zoom,
            cancelled: false
        };

        // Dispatch initial batch of tiles (one per worker)
        for (let i = 0; i < Math.min(NUM_WORKERS, tileOrder.length); i++) {
            dispatchNextTile();
        }
    }

    // Apply shading in parallel batches
    function applyViewportShadingParallel() {
        if (!fullRenderState || fullRenderState.cancelled) {
            fullRenderState = null;
            return;
        }

        const state = fullRenderState;
        const { ctx, width, height, centerX: cX, centerY: cY, zoom: z, tileOrder } = state;

        const halfScreenWidth = width / 2;
        const halfScreenHeight = height / 2;
        const lightX = -1, lightY = -1;
        const lightMag = Math.sqrt(2);

        let tileIndex = 0;
        const BATCH_SIZE = 4; // Process multiple tiles per frame

        function shadingBatch() {
            if (state.cancelled) {
                fullRenderState = null;
                return;
            }

            const endIndex = Math.min(tileIndex + BATCH_SIZE, tileOrder.length);

            for (let i = tileIndex; i < endIndex; i++) {
                const tile = tileOrder[i];
                const tileX = tile.x;
                const tileY = tile.y;

                const startX = Math.max(1, tileX * TILE_SIZE);
                const startY = Math.max(1, tileY * TILE_SIZE);
                const endX = Math.min((tileX + 1) * TILE_SIZE, width - 1);
                const endY = Math.min((tileY + 1) * TILE_SIZE, height - 1);

                if (endX > startX && endY > startY) {
                    const tileWidth = endX - startX;
                    const tileHeight = endY - startY;
                    const tileImageData = ctx.getImageData(startX, startY, tileWidth, tileHeight);
                    const data = tileImageData.data;

                    for (let py = 0; py < tileHeight; py++) {
                        for (let px = 0; px < tileWidth; px++) {
                            const screenX = startX + px;
                            const screenY = startY + py;

                            const worldX = cX + (screenX - halfScreenWidth) / z;
                            const worldY = cY + (screenY - halfScreenHeight) / z;
                            const worldXR = cX + (screenX + 1 - halfScreenWidth) / z;
                            const worldYD = cY + (screenY + 1 - halfScreenHeight) / z;

                            const elevation = world.getElevation(worldX, worldY, WORLD_WIDTH, WORLD_HEIGHT);
                            const eRight = world.getElevation(worldXR, worldY, WORLD_WIDTH, WORLD_HEIGHT);
                            const eDown = world.getElevation(worldX, worldYD, WORLD_WIDTH, WORLD_HEIGHT);

                            const dx = (elevation - eRight) * 2;
                            const dy = (elevation - eDown) * 2;
                            const shade = (dx * lightX + dy * lightY) / lightMag * 40;

                            const pixelIdx = (py * tileWidth + px) * 4;
                            data[pixelIdx] = Math.max(0, Math.min(255, data[pixelIdx] + shade));
                            data[pixelIdx + 1] = Math.max(0, Math.min(255, data[pixelIdx + 1] + shade));
                            data[pixelIdx + 2] = Math.max(0, Math.min(255, data[pixelIdx + 2] + shade));
                        }
                    }

                    ctx.putImageData(tileImageData, startX, startY);
                }
            }

            tileIndex = endIndex;

            if (tileIndex < tileOrder.length) {
                requestAnimationFrame(shadingBatch);
            } else {
                fullRenderState = null;
            }
        }

        shadingBatch();
    }

    // Cancel any ongoing full render
    function cancelFullRender() {
        if (fullRenderState) {
            fullRenderState.cancelled = true;
            fullRenderState = null;
        }
    }

    // Request a high-res render (debounced for rapid interactions)
    function requestRender() {
        // Use WebGPU for instant rendering if available
        if (useWebGPU && gpuRenderer) {
            // Cancel any pending Canvas 2D renders
            cancelFullRender();
            if (renderTimeoutId) {
                clearTimeout(renderTimeoutId);
                renderTimeoutId = null;
            }
            // GPU render is instant - no debounce needed
            gpuRenderer.render(centerX, centerY, zoom);
            return;
        }

        // Fallback: Canvas 2D worker-based rendering
        // Cancel any pending or ongoing render
        cancelFullRender();
        if (renderTimeoutId) {
            clearTimeout(renderTimeoutId);
            renderTimeoutId = null;
        }

        // Debounce to avoid starting too many renders during rapid interaction
        renderTimeoutId = setTimeout(() => {
            startFullRender();
            renderTimeoutId = null;
        }, RENDER_DEBOUNCE);
    }

    // Initial render
    if (useWebGPU && gpuRenderer) {
        gpuRenderer.render(centerX, centerY, zoom);
    } else {
        startFullRender();
    }

    // Mouse wheel zoom
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();

        const mouseX = e.clientX;
        const mouseY = e.clientY;

        const worldBefore = screenToWorld(mouseX, mouseY);

        const zoomDelta = -e.deltaY * ZOOM_SENSITIVITY;
        const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * (1 + zoomDelta)));

        zoom = newZoom;

        const worldAfter = screenToWorld(mouseX, mouseY);

        centerX += worldBefore.x - worldAfter.x;
        centerY += worldBefore.y - worldAfter.y;

        requestRender();
    }, { passive: false });

    // Snapshot of canvas before drag for instant panning
    let dragSnapshot = null;
    let dragStartCenterX = 0;
    let dragStartCenterY = 0;

    // Mouse drag for panning
    canvas.addEventListener('mousedown', (e) => {
        if (e.button === 0) {
            isDragging = true;
            lastMouseX = e.clientX;
            lastMouseY = e.clientY;
            dragStartCenterX = centerX;
            dragStartCenterY = centerY;
            canvas.style.cursor = 'grabbing';

            // Cancel any ongoing renders
            cancelFullRender();
            if (renderTimeoutId) {
                clearTimeout(renderTimeoutId);
                renderTimeoutId = null;
            }

            // Only take snapshot for Canvas 2D fallback (GPU is fast enough for real-time)
            if (!useWebGPU) {
                dragSnapshot = world.ctx.getImageData(0, 0, canvas.width, canvas.height);
            }
        }
    });

    canvas.addEventListener('mousemove', (e) => {
        const screenX = e.clientX;
        const screenY = e.clientY;

        if (isDragging) {
            const pixelDeltaX = e.clientX - lastMouseX;
            const pixelDeltaY = e.clientY - lastMouseY;

            // Update world center
            centerX -= pixelDeltaX / zoom;
            centerY -= pixelDeltaY / zoom;

            lastMouseX = e.clientX;
            lastMouseY = e.clientY;

            // WebGPU: Real-time rendering during drag
            if (useWebGPU && gpuRenderer) {
                gpuRenderer.render(centerX, centerY, zoom);
            } else if (dragSnapshot) {
                // Canvas 2D fallback: Use snapshot-based panning
                const totalPixelOffsetX = (dragStartCenterX - centerX) * zoom;
                const totalPixelOffsetY = (dragStartCenterY - centerY) * zoom;

                // Instantly redraw by translating the snapshot
                const ctx = world.ctx;
                ctx.fillStyle = '#1a1a2e'; // Dark background for edges
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                // Create temp canvas for the snapshot
                const tempCanvas = document.createElement('canvas');
                tempCanvas.width = canvas.width;
                tempCanvas.height = canvas.height;
                const tempCtx = tempCanvas.getContext('2d');
                tempCtx.putImageData(dragSnapshot, 0, 0);

                // Draw translated
                ctx.drawImage(tempCanvas, totalPixelOffsetX, totalPixelOffsetY);
            }
        }

        // Get world coordinates for display (throttled during drag)
        const worldCoords = screenToWorld(screenX, screenY);
        const worldX = worldCoords.x;
        const worldY = worldCoords.y;

        const elevation = world.getElevation(worldX, worldY, WORLD_WIDTH, WORLD_HEIGHT);
        const moisture = world.getMoisture(worldX, worldY, WORLD_WIDTH, WORLD_HEIGHT, elevation);
        const temperature = world.getTemperature(worldX, worldY, WORLD_WIDTH, WORLD_HEIGHT, elevation);
        const biome = world.getBiome(elevation, moisture, temperature);
        const elevationMeters = elevationToMeters(elevation);

        const elevationStr = `${elevationMeters}m`;
        coordinates.textContent = `X: ${Math.round(worldX)}, Y: ${Math.round(worldY)} | ${biome.name} | Zoom: ${zoom.toFixed(1)}x`;
    });

    canvas.addEventListener('mouseup', () => {
        if (isDragging) {
            isDragging = false;
            dragSnapshot = null;
            canvas.style.cursor = 'crosshair';
            // Regenerate the map to fill in edges
            requestRender();
        }
    });

    canvas.addEventListener('mouseleave', () => {
        if (isDragging) {
            isDragging = false;
            dragSnapshot = null;
            canvas.style.cursor = 'crosshair';
            requestRender();
        }
    });

    // Reset view on double click
    canvas.addEventListener('dblclick', () => {
        zoom = 1;
        centerX = WORLD_WIDTH / 2;
        centerY = WORLD_HEIGHT / 2;
        requestRender();
    });

    // Handle window resize
    window.addEventListener('resize', () => {
        resizeCanvas();
        requestRender();
        // Resize simulation renderer
        if (window.simRenderer) {
            window.simRenderer.handleResize();
        }
    });

    // Store world reference
    window.world = world;

    // ========================================
    // SIMULATION INITIALIZATION
    // ========================================

    // Initialize simulation engine
    const simEngine = new SimulationEngine(world);
    simEngine.worldWidth = WORLD_WIDTH;
    simEngine.worldHeight = WORLD_HEIGHT;

    // Get simulation overlay canvas
    const simCanvas = document.getElementById('simCanvas');

    // Initialize simulation renderer with overlay canvas
    const simRenderer = new SimulationRenderer(canvas, simCanvas, simEngine);
    simRenderer.handleResize();
    simRenderer.updateView(centerX, centerY, zoom);

    // Initialize simulation UI
    const simUI = new SimulationUI(simEngine, simRenderer);

    // Set up teleport-to-city callback
    simUI.onGoToCity = (worldX, worldY) => {
        centerX = worldX;
        centerY = worldY;
        zoom = 3; // Zoom in to see the city better
        requestRender();
    };

    // Generate the initial world
    console.log('Generating simulation world...');
    simEngine.generateInitialWorld();

    // Start UI updates
    simUI.start();

    // Store references globally
    window.simEngine = simEngine;
    window.simRenderer = simRenderer;
    window.simUI = simUI;

    // Hook simulation rendering into the main render loop
    let simAnimationFrame = null;

    function renderSimulation(timestamp) {
        // Update renderer view state
        simRenderer.updateView(centerX, centerY, zoom);

        // Render simulation overlay
        simRenderer.render(timestamp);

        // Continue loop
        simAnimationFrame = requestAnimationFrame(renderSimulation);
    }

    // Start simulation render loop
    simAnimationFrame = requestAnimationFrame(renderSimulation);

    // Add click handler for city selection
    canvas.addEventListener('click', (e) => {
        if (isDragging) return; // Don't select during drag

        const city = simRenderer.getCityAtScreen(e.clientX, e.clientY);
        if (city) {
            simUI.showCityInfo(city);
        }
    });

    // Override the requestRender to also update simulation
    const originalRequestRender = requestRender;
    requestRender = function () {
        originalRequestRender();
        simRenderer.updateView(centerX, centerY, zoom);
    };

    console.log('Simulation initialized!');
    console.log(`  - ${simEngine.empires.length} empires`);
    console.log(`  - ${simEngine.cities.length} cities`);
});
