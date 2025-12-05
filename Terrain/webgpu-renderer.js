/**
 * WebGPU Terrain Renderer
 * Renders terrain using compute shaders for maximum performance
 */

class WebGPURenderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.device = null;
        this.context = null;
        this.pipeline = null;
        this.bindGroup = null;
        this.outputTexture = null;
        this.uniformBuffer = null;
        this.permutationBuffer = null;
        this.biomeColorsBuffer = null;
        this.initialized = false;

        // World seed
        this.seed = 42;
        this.scale = 0.004;
    }

    // Check if WebGPU is supported
    static async isSupported() {
        if (!navigator.gpu) {
            return false;
        }
        try {
            const adapter = await navigator.gpu.requestAdapter();
            return adapter !== null;
        } catch (e) {
            return false;
        }
    }

    // Initialize WebGPU
    async init() {
        if (!navigator.gpu) {
            throw new Error('WebGPU not supported');
        }

        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) {
            throw new Error('No WebGPU adapter found');
        }

        this.device = await adapter.requestDevice();
        this.context = this.canvas.getContext('webgpu');

        const format = navigator.gpu.getPreferredCanvasFormat();
        this.context.configure({
            device: this.device,
            format: format,
            alphaMode: 'opaque',
        });

        // Generate permutation table for noise
        const permutation = this.generatePermutation(this.seed);

        // Create permutation buffer
        this.permutationBuffer = this.device.createBuffer({
            size: 512 * 4, // 512 u32 values
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.device.queue.writeBuffer(this.permutationBuffer, 0, new Uint32Array(permutation));

        // Biome colors (22 biomes × 3 color components)
        const biomeColors = new Float32Array([
            // DEEP_OCEAN
            20 / 255, 45 / 255, 80 / 255, 0,
            // OCEAN
            35 / 255, 75 / 255, 120 / 255, 0,
            // COASTAL
            50 / 255, 110 / 255, 150 / 255, 0,
            // REEF
            60 / 255, 130 / 255, 160 / 255, 0,
            // BEACH
            210 / 255, 190 / 255, 150 / 255, 0,
            // SUBTROPICAL_DESERT
            210 / 255, 180 / 255, 130 / 255, 0,
            // TEMPERATE_DESERT
            190 / 255, 170 / 255, 120 / 255, 0,
            // COLD_DESERT
            160 / 255, 160 / 255, 150 / 255, 0,
            // SAVANNA
            170 / 255, 160 / 255, 80 / 255, 0,
            // DRY_GRASSLAND
            150 / 255, 160 / 255, 70 / 255, 0,
            // GRASSLAND
            100 / 255, 140 / 255, 60 / 255, 0,
            // SHRUBLAND
            120 / 255, 130 / 255, 70 / 255, 0,
            // TEMPERATE_FOREST
            60 / 255, 100 / 255, 50 / 255, 0,
            // TROPICAL_FOREST
            45 / 255, 90 / 255, 40 / 255, 0,
            // RAINFOREST
            30 / 255, 70 / 255, 30 / 255, 0,
            // BOREAL_FOREST
            50 / 255, 80 / 255, 60 / 255, 0,
            // TAIGA
            60 / 255, 80 / 255, 60 / 255, 0,
            // TUNDRA
            140 / 255, 150 / 255, 140 / 255, 0,
            // BARE
            110 / 255, 110 / 255, 110 / 255, 0,
            // SCORCHED
            90 / 255, 80 / 255, 70 / 255, 0,
            // MOUNTAIN
            80 / 255, 80 / 255, 80 / 255, 0,
            // SNOW
            245 / 255, 250 / 255, 255 / 255, 0,
            // ICE
            210 / 255, 230 / 255, 245 / 255, 0,
        ]);

        this.biomeColorsBuffer = this.device.createBuffer({
            size: biomeColors.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.device.queue.writeBuffer(this.biomeColorsBuffer, 0, biomeColors);

        // Create uniform buffer for view state
        // centerX, centerY, zoom, width, height, seed, scale, padding
        this.uniformBuffer = this.device.createBuffer({
            size: 32, // 8 floats
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });

        // Create compute shader
        const shaderModule = this.device.createShaderModule({
            code: this.getShaderCode(),
        });

        // Create compute pipeline
        this.computePipeline = this.device.createComputePipeline({
            layout: 'auto',
            compute: {
                module: shaderModule,
                entryPoint: 'main',
            },
        });

        // Create render pipeline for displaying texture
        this.renderPipeline = this.device.createRenderPipeline({
            layout: 'auto',
            vertex: {
                module: this.device.createShaderModule({
                    code: `
                        @vertex
                        fn main(@builtin(vertex_index) vertexIndex: u32) -> @builtin(position) vec4f {
                            var pos = array<vec2f, 6>(
                                vec2f(-1.0, -1.0),
                                vec2f(1.0, -1.0),
                                vec2f(-1.0, 1.0),
                                vec2f(-1.0, 1.0),
                                vec2f(1.0, -1.0),
                                vec2f(1.0, 1.0)
                            );
                            return vec4f(pos[vertexIndex], 0.0, 1.0);
                        }
                    `,
                }),
                entryPoint: 'main',
            },
            fragment: {
                module: this.device.createShaderModule({
                    code: `
                        @group(0) @binding(0) var outputTexture: texture_2d<f32>;
                        
                        @fragment
                        fn main(@builtin(position) fragCoord: vec4f) -> @location(0) vec4f {
                            let coords = vec2i(fragCoord.xy);
                            return textureLoad(outputTexture, coords, 0);
                        }
                    `,
                }),
                entryPoint: 'main',
                targets: [{
                    format: format,
                }],
            },
            primitive: {
                topology: 'triangle-list',
            },
        });

        this.initialized = true;
        console.log('WebGPU initialized successfully');
    }

    // Generate permutation table
    generatePermutation(seed) {
        const perm = new Array(256);
        for (let i = 0; i < 256; i++) perm[i] = i;

        // Seeded shuffle
        let n = seed;
        for (let i = 255; i > 0; i--) {
            n = (n * 16807) % 2147483647;
            const j = n % (i + 1);
            [perm[i], perm[j]] = [perm[j], perm[i]];
        }

        // Double the permutation table
        const result = new Array(512);
        for (let i = 0; i < 512; i++) {
            result[i] = perm[i & 255];
        }
        return result;
    }

    // WGSL Compute Shader
    getShaderCode() {
        return `
            struct Uniforms {
                centerX: f32,
                centerY: f32,
                zoom: f32,
                width: f32,
                height: f32,
                seed: f32,
                scale: f32,
                padding: f32,
            }

            @group(0) @binding(0) var<uniform> uniforms: Uniforms;
            @group(0) @binding(1) var<storage, read> perm: array<u32>;
            @group(0) @binding(2) var<storage, read> biomeColors: array<vec4f>;
            @group(0) @binding(3) var outputTexture: texture_storage_2d<rgba8unorm, write>;

            // Noise utility functions
            fn fade(t: f32) -> f32 {
                return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
            }

            fn lerp(a: f32, b: f32, t: f32) -> f32 {
                return a + t * (b - a);
            }

            fn mod256(n: i32) -> u32 {
                return u32(((n % 256) + 256) % 256);
            }

            fn grad(hash: u32, x: f32, y: f32) -> f32 {
                let h = hash & 7u;
                let u = select(y, x, h < 4u);
                let v = select(x, y, h < 4u);
                let s1 = select(1.0, -1.0, (h & 1u) != 0u);
                let s2 = select(1.0, -1.0, (h & 2u) != 0u);
                return s1 * u + s2 * 2.0 * v;
            }

            fn noise2D(x: f32, y: f32) -> f32 {
                let xi = i32(floor(x));
                let yi = i32(floor(y));
                
                let X = mod256(xi);
                let Y = mod256(yi);
                
                let xf = x - floor(x);
                let yf = y - floor(y);
                
                let u = fade(xf);
                let v = fade(yf);
                
                let A = perm[X] + Y;
                let B = perm[(X + 1u) & 255u] + Y;
                
                let n1 = lerp(
                    grad(perm[A & 511u], xf, yf),
                    grad(perm[B & 511u], xf - 1.0, yf),
                    u
                );
                let n2 = lerp(
                    grad(perm[(A + 1u) & 511u], xf, yf - 1.0),
                    grad(perm[(B + 1u) & 511u], xf - 1.0, yf - 1.0),
                    u
                );
                
                return lerp(n1, n2, v) * 0.5;
            }

            fn fbm(x: f32, y: f32, octaves: i32) -> f32 {
                var value = 0.0;
                var amplitude = 1.0;
                var frequency = 1.0;
                var maxValue = 0.0;
                
                for (var i = 0; i < octaves; i++) {
                    value += noise2D(x * frequency, y * frequency) * amplitude;
                    maxValue += amplitude;
                    amplitude *= 0.5;
                    frequency *= 2.0;
                }
                
                return value / maxValue;
            }

            fn warpedNoise(x: f32, y: f32, warpAmount: f32, octaves: i32) -> f32 {
                let warpX = fbm(x + 5.3, y + 1.7, octaves) * warpAmount;
                let warpY = fbm(x + 8.1, y + 2.9, octaves) * warpAmount;
                return fbm(x + warpX, y + warpY, octaves);
            }

            fn ridgedNoise(x: f32, y: f32, octaves: i32) -> f32 {
                var value = 0.0;
                var amplitude = 1.0;
                var frequency = 1.0;
                var maxValue = 0.0;
                
                for (var i = 0; i < octaves; i++) {
                    var n = noise2D(x * frequency, y * frequency);
                    n = 1.0 - abs(n);
                    n = n * n;
                    value += n * amplitude;
                    maxValue += amplitude;
                    amplitude *= 0.5;
                    frequency *= 2.0;
                }
                
                return value / maxValue * 2.0 - 1.0;
            }

            fn billowyNoise(x: f32, y: f32, octaves: i32) -> f32 {
                var value = 0.0;
                var amplitude = 1.0;
                var frequency = 1.0;
                var maxValue = 0.0;
                
                for (var i = 0; i < octaves; i++) {
                    value += abs(noise2D(x * frequency, y * frequency)) * amplitude;
                    maxValue += amplitude;
                    amplitude *= 0.5;
                    frequency *= 2.0;
                }
                
                return value / maxValue * 2.0 - 1.0;
            }

            fn voronoiNoise(x: f32, y: f32) -> f32 {
                let ix = i32(floor(x));
                let iy = i32(floor(y));
                var minDist = 1000.0;
                
                for (var dy = -1; dy <= 1; dy++) {
                    for (var dx = -1; dx <= 1; dx++) {
                        let cx = ix + dx;
                        let cy = iy + dy;
                        let hashX = mod256(cx);
                        let hashY = mod256(cy);
                        let hash = perm[(hashX + perm[hashY]) & 255u];
                        let px = f32(cx) + f32(hash) / 255.0;
                        let py = f32(cy) + f32(perm[hash]) / 255.0;
                        let dist = sqrt(pow(x - px, 2.0) + pow(y - py, 2.0));
                        minDist = min(minDist, dist);
                    }
                }
                
                return minDist * 2.0 - 1.0;
            }

            fn getElevation(worldX: f32, worldY: f32) -> f32 {
                let nx = worldX * uniforms.scale;
                let ny = worldY * uniforms.scale;
                
                // Base continental shapes
                var continents = fbm(nx * 0.6, ny * 0.6, 6);
                let continents2 = warpedNoise(nx * 1.0, ny * 1.0, 0.5, 4);
                continents = continents * 0.7 + continents2 * 0.3;
                
                let oceanLevel = 0.15;
                
                // Jagged coastline detail
                let coastJagged1 = fbm(nx * 15.0, ny * 15.0, 4) * 0.02;
                let coastJagged2 = noise2D(nx * 25.0, ny * 25.0) * 0.01;
                let coastJagged3 = noise2D(nx * 50.0, ny * 50.0) * 0.005;
                let jaggedDetail = coastJagged1 + coastJagged2 + coastJagged3;
                
                let ridges = ridgedNoise(nx * 2.5, ny * 2.5, 5) * 0.15;
                let voronoi = voronoiNoise(nx * 4.0, ny * 4.0) * 0.05;
                
                var elevation = continents + jaggedDetail + voronoi;
                
                if (elevation > oceanLevel + 0.1) {
                    elevation += max(0.0, ridges);
                }
                
                // Rivers
                var rivers = ridgedNoise(nx * 1.2, ny * 1.2, 4);
                rivers = pow(abs(rivers), 10.0);
                
                if (elevation > oceanLevel) {
                    elevation -= rivers * 0.15;
                }
                
                // Fine detail
                let fineDetail = fbm(nx * 8.0, ny * 8.0, 3) * 0.01;
                elevation += fineDetail;
                
                let microDetail = noise2D(nx * 40.0, ny * 40.0) * 0.005;
                elevation += microDetail;
                
                elevation = (elevation + 1.0) / 2.0;
                elevation = elevation * 0.82;
                
                return clamp(elevation, 0.0, 1.0);
            }

            fn getMoisture(worldX: f32, worldY: f32, elevation: f32) -> f32 {
                let nx = worldX * uniforms.scale;
                let ny = worldY * uniforms.scale;
                
                var moisture = warpedNoise(nx * 1.5, ny * 1.5, 0.4, 4);
                moisture += billowyNoise(nx * 3.0, ny * 3.0, 4) * 0.3;
                
                if (elevation > 0.6) {
                    moisture -= (elevation - 0.6) * 0.5;
                }
                if (elevation > 0.35 && elevation < 0.55) {
                    moisture += 0.15;
                }
                
                moisture = (moisture + 1.0) / 2.0;
                return clamp(moisture, 0.0, 1.0);
            }

            fn getTemperature(worldX: f32, worldY: f32, elevation: f32) -> f32 {
                let nx = worldX * uniforms.scale;
                let ny = worldY * uniforms.scale;
                
                var temperature = warpedNoise(nx * 0.3, ny * 0.3, 0.4, 4);
                temperature += fbm(nx * 0.8, ny * 0.8, 3) * 0.3;
                
                temperature = (temperature + 1.0) / 2.0;
                
                if (elevation > 0.45) {
                    temperature -= (elevation - 0.45) * 0.8;
                }
                
                temperature += noise2D(nx * 4.0, ny * 4.0) * 0.08;
                
                return clamp(temperature, 0.0, 1.0);
            }

            fn getBiomeIndex(elevation: f32, moisture: f32, temperature: f32) -> u32 {
                // Water biomes
                if (elevation < 0.25) { return 0u; } // DEEP_OCEAN
                if (elevation < 0.32) { return 1u; } // OCEAN
                if (elevation < 0.38) {
                    return select(2u, 3u, temperature > 0.6); // COASTAL or REEF
                }
                if (elevation < 0.42) { return 4u; } // BEACH
                
                // Mountain/high elevation
                if (elevation > 0.88) { return 21u; } // SNOW
                if (elevation > 0.82) {
                    return select(21u, 22u, temperature < 0.3); // SNOW or ICE
                }
                if (elevation > 0.75) { return 18u; } // BARE
                if (elevation > 0.68) { return 20u; } // MOUNTAIN
                
                // Temperature-based biomes
                if (temperature < 0.15) {
                    if (moisture < 0.25) { return 19u; } // SCORCHED
                    if (moisture < 0.5) { return 17u; } // TUNDRA
                    return 22u; // ICE
                }
                if (temperature < 0.35) {
                    if (moisture < 0.2) { return 7u; } // COLD_DESERT
                    if (moisture < 0.4) { return 17u; } // TUNDRA
                    if (moisture < 0.65) { return 16u; } // TAIGA
                    return 15u; // BOREAL_FOREST
                }
                if (temperature < 0.6) {
                    if (moisture < 0.15) { return 6u; } // TEMPERATE_DESERT
                    if (moisture < 0.3) { return 11u; } // SHRUBLAND
                    if (moisture < 0.5) { return 9u; } // DRY_GRASSLAND
                    if (moisture < 0.7) { return 10u; } // GRASSLAND
                    return 12u; // TEMPERATE_FOREST
                }
                if (temperature < 0.8) {
                    if (moisture < 0.15) { return 5u; } // SUBTROPICAL_DESERT
                    if (moisture < 0.35) { return 8u; } // SAVANNA
                    if (moisture < 0.55) { return 10u; } // GRASSLAND
                    if (moisture < 0.75) { return 13u; } // TROPICAL_FOREST
                    return 14u; // RAINFOREST
                }
                
                // Hot/Tropical
                if (moisture < 0.1) { return 5u; } // SUBTROPICAL_DESERT
                if (moisture < 0.3) { return 8u; } // SAVANNA
                if (moisture < 0.5) { return 13u; } // TROPICAL_FOREST
                return 14u; // RAINFOREST
            }

            fn applyColorVariation(baseColor: vec3f, worldX: f32, worldY: f32, elevation: f32) -> vec3f {
                let nx = worldX * uniforms.scale;
                let ny = worldY * uniforms.scale;
                
                let detail = noise2D(nx * 12.0, ny * 12.0);
                let microDetail = noise2D(nx * 50.0, ny * 50.0);
                
                let slopeVariation = detail * 15.0 / 255.0;
                let hueShift = microDetail * 8.0 / 255.0;
                let elevationShade = (elevation - 0.5) * 20.0 / 255.0;
                
                return clamp(vec3f(
                    baseColor.r + slopeVariation + hueShift + elevationShade,
                    baseColor.g + slopeVariation + elevationShade,
                    baseColor.b + slopeVariation - hueShift + elevationShade
                ), vec3f(0.0), vec3f(1.0));
            }

            fn applyShading(color: vec3f, worldX: f32, worldY: f32) -> vec3f {
                let lightX = -1.0;
                let lightY = -1.0;
                let lightMag = sqrt(2.0);
                
                let elevation = getElevation(worldX, worldY);
                let eRight = getElevation(worldX + 1.0 / uniforms.zoom, worldY);
                let eDown = getElevation(worldX, worldY + 1.0 / uniforms.zoom);
                
                let dx = (elevation - eRight) * 2.0;
                let dy = (elevation - eDown) * 2.0;
                let shade = (dx * lightX + dy * lightY) / lightMag * 40.0 / 255.0;
                
                return clamp(color + vec3f(shade), vec3f(0.0), vec3f(1.0));
            }

            @compute @workgroup_size(16, 16)
            fn main(@builtin(global_invocation_id) globalId: vec3u) {
                let screenX = globalId.x;
                let screenY = globalId.y;
                
                if (screenX >= u32(uniforms.width) || screenY >= u32(uniforms.height)) {
                    return;
                }
                
                let halfWidth = uniforms.width / 2.0;
                let halfHeight = uniforms.height / 2.0;
                
                let worldX = uniforms.centerX + (f32(screenX) - halfWidth) / uniforms.zoom;
                let worldY = uniforms.centerY + (f32(screenY) - halfHeight) / uniforms.zoom;
                
                // Calculate terrain properties
                let elevation = getElevation(worldX, worldY);
                let moisture = getMoisture(worldX, worldY, elevation);
                let temperature = getTemperature(worldX, worldY, elevation);
                
                // Get biome and apply color
                let biomeIndex = getBiomeIndex(elevation, moisture, temperature);
                let baseColor = biomeColors[biomeIndex].rgb;
                
                var color = applyColorVariation(baseColor, worldX, worldY, elevation);
                color = applyShading(color, worldX, worldY);
                
                textureStore(outputTexture, vec2i(i32(screenX), i32(screenY)), vec4f(color, 1.0));
            }
        `;
    }

    // Resize handling
    handleResize() {
        if (!this.initialized) return;

        const width = this.canvas.width;
        const height = this.canvas.height;

        // Recreate output texture
        if (this.outputTexture) {
            this.outputTexture.destroy();
        }

        this.outputTexture = this.device.createTexture({
            size: [width, height],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
        });

        // Recreate bind groups
        this.computeBindGroup = this.device.createBindGroup({
            layout: this.computePipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: this.uniformBuffer } },
                { binding: 1, resource: { buffer: this.permutationBuffer } },
                { binding: 2, resource: { buffer: this.biomeColorsBuffer } },
                { binding: 3, resource: this.outputTexture.createView() },
            ],
        });

        this.renderBindGroup = this.device.createBindGroup({
            layout: this.renderPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: this.outputTexture.createView() },
            ],
        });
    }

    // Render the terrain
    render(centerX, centerY, zoom) {
        if (!this.initialized) return;

        const width = this.canvas.width;
        const height = this.canvas.height;

        // Update uniforms
        const uniforms = new Float32Array([
            centerX,
            centerY,
            zoom,
            width,
            height,
            this.seed,
            this.scale,
            0, // padding
        ]);
        this.device.queue.writeBuffer(this.uniformBuffer, 0, uniforms);

        // Begin command encoding
        const commandEncoder = this.device.createCommandEncoder();

        // Compute pass
        const computePass = commandEncoder.beginComputePass();
        computePass.setPipeline(this.computePipeline);
        computePass.setBindGroup(0, this.computeBindGroup);

        // Dispatch workgroups (16x16 threads per workgroup)
        const workgroupsX = Math.ceil(width / 16);
        const workgroupsY = Math.ceil(height / 16);
        computePass.dispatchWorkgroups(workgroupsX, workgroupsY);
        computePass.end();

        // Render pass to display texture on canvas
        const renderPass = commandEncoder.beginRenderPass({
            colorAttachments: [{
                view: this.context.getCurrentTexture().createView(),
                loadOp: 'clear',
                storeOp: 'store',
                clearValue: { r: 0, g: 0, b: 0, a: 1 },
            }],
        });
        renderPass.setPipeline(this.renderPipeline);
        renderPass.setBindGroup(0, this.renderBindGroup);
        renderPass.draw(6);
        renderPass.end();

        // Submit commands
        this.device.queue.submit([commandEncoder.finish()]);
    }

    // Cleanup
    destroy() {
        if (this.outputTexture) this.outputTexture.destroy();
        if (this.uniformBuffer) this.uniformBuffer.destroy();
        if (this.permutationBuffer) this.permutationBuffer.destroy();
        if (this.biomeColorsBuffer) this.biomeColorsBuffer.destroy();
    }
}

// Export for use
window.WebGPURenderer = WebGPURenderer;
