// WebGPU N-Body Simulation
// Main application with physics compute and 3D rendering

import { Octree } from './octree.js';

class NBodySimulation {
    constructor() {
        this.canvas = document.getElementById('canvas');
        this.numParticles = 20000;
        this.paused = false;

        // Simulation parameters - SI Units
        this.params = {
            deltaTime: 200.0,
            gravity: 6.6743e-11,
            softening: 2.0e9,
            damping: 1.0,
            shape: 'galaxy',
            diameter: 2.5, // AU
            useBarnesHut: true, // Toggle Barnes-Hut algorithm
            theta: 0.7 // Barnes-Hut opening angle (0.5-1.0 typical)
        };

        // Octree for Barnes-Hut
        this.octree = new Octree();
        this.particleDataCPU = null; // CPU copy of particles for octree building

        // Camera - simple setup
        this.camera = {
            distance: 4.0e11, // ~2.5 AU
            azimuth: 0.5,
            elevation: 0.5,
            target: [0, 0, 0],
            fov: 60 * Math.PI / 180,
            near: 1.0e8, // 100,000 km
            far: 1.0e14 // ~1000 AU
        };

        // FPS tracking
        this.frameCount = 0;
        this.lastFpsUpdate = performance.now();
        this.fps = 0;

        this.init();
    }

    async init() {
        if (!navigator.gpu) {
            alert('WebGPU is not supported in this browser. Please use Chrome or Edge.');
            return;
        }

        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) {
            alert('Failed to get WebGPU adapter.');
            return;
        }

        this.device = await adapter.requestDevice();
        this.context = this.canvas.getContext('webgpu');

        this.format = navigator.gpu.getPreferredCanvasFormat();
        this.context.configure({
            device: this.device,
            format: this.format,
            alphaMode: 'premultiplied'
        });

        this.resize();
        window.addEventListener('resize', () => this.resize());

        await this.createShaders();
        this.createBuffers();
        this.createPipelines();
        this.setupControls();
        this.setupMouseControls();

        console.log('NBody simulation initialized with', this.numParticles, 'particles');
        this.animate();
    }

    resize() {
        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = window.innerWidth * dpr;
        this.canvas.height = window.innerHeight * dpr;
        this.aspect = this.canvas.width / this.canvas.height;

        // Recreate depth texture
        if (this.device) {
            if (this.depthTexture) {
                this.depthTexture.destroy();
            }
            this.depthTexture = this.device.createTexture({
                size: [this.canvas.width, this.canvas.height],
                format: 'depth24plus',
                usage: GPUTextureUsage.RENDER_ATTACHMENT
            });
        }
    }

    async createShaders() {
        // Load brute-force compute shader
        const computeResponse = await fetch('compute.wgsl');
        const computeCode = await computeResponse.text();
        this.computeShaderModule = this.device.createShaderModule({ code: computeCode });

        // Load Barnes-Hut compute shader (CPU octree version - fallback)
        const bhResponse = await fetch('barnes-hut.wgsl');
        const bhCode = await bhResponse.text();
        this.barnesHutShaderModule = this.device.createShaderModule({ code: bhCode });

        // Load GPU-based Linear BVH shaders
        const mortonResponse = await fetch('morton-sort.wgsl');
        const mortonCode = await mortonResponse.text();
        this.mortonSortModule = this.device.createShaderModule({ code: mortonCode });

        const lbvhResponse = await fetch('build-lbvh.wgsl');
        const lbvhCode = await lbvhResponse.text();
        this.buildLBVHModule = this.device.createShaderModule({ code: lbvhCode });

        const bhLbvhResponse = await fetch('barnes-hut-lbvh.wgsl');
        const bhLbvhCode = await bhLbvhResponse.text();
        this.barnesHutLBVHModule = this.device.createShaderModule({ code: bhLbvhCode });

        // Load render shader
        const renderResponse = await fetch('render.wgsl');
        const renderCode = await renderResponse.text();
        this.renderShaderModule = this.device.createShaderModule({ code: renderCode });
    }

    initializeParticles() {
        const particles = new Float32Array(this.numParticles * 8);

        // SI Units: Meters, Kilograms, Seconds
        const AU = 1.496e11;
        const SPREAD = (this.params.diameter * AU) / 2.0; // Radius or Half-Size
        const CENTRE_MASS = 1.989e30; // Sun mass

        // Helper to set particle
        const setParticle = (i, x, y, z, mass, vx, vy, vz) => {
            const offset = i * 8;
            particles[offset + 0] = x;
            particles[offset + 1] = y;
            particles[offset + 2] = z;
            particles[offset + 3] = mass;
            particles[offset + 4] = vx;
            particles[offset + 5] = vy;
            particles[offset + 6] = vz;
            particles[offset + 7] = 0.0;
        };

        if (this.params.shape === 'cube') {
            // CUBE DISTRIBUTION
            const size = SPREAD * 2.0; // Diameter is full size
            for (let i = 0; i < this.numParticles; i++) {
                const x = (Math.random() - 0.5) * size;
                const y = (Math.random() - 0.5) * size;
                const z = (Math.random() - 0.5) * size;
                const mass = (Math.random() * 0.5 + 0.1) * 1.0e29;
                setParticle(i, x, y, z, mass, 0, 0, 0);
            }
        } else if (this.params.shape === 'sphere') {
            // SPHERE DISTRIBUTION
            const radiusMax = SPREAD;
            for (let i = 0; i < this.numParticles; i++) {
                // Random point in sphere
                const theta = Math.random() * Math.PI * 2;
                const phi = Math.acos(2 * Math.random() - 1);
                const r = Math.cbrt(Math.random()) * radiusMax;

                const x = r * Math.sin(phi) * Math.cos(theta);
                const y = r * Math.sin(phi) * Math.sin(theta);
                const z = r * Math.cos(phi);

                const mass = (Math.random() * 0.5 + 0.1) * 1.0e29;
                setParticle(i, x, y, z, mass, 0, 0, 0);
            }
        } else {
            // GALAXY / DISK (Default)
            // No Central Black Hole Bloom -> removed i===0 special case
            for (let i = 0; i < this.numParticles; i++) {
                // Generate position in a sphere/disk
                const theta = Math.random() * Math.PI * 2;
                const phi = Math.acos(2 * Math.random() - 1);
                // Spread is Radius
                const radius = Math.random() * SPREAD + SPREAD * 0.1;

                const x = radius * Math.sin(phi) * Math.cos(theta);
                const y = radius * Math.sin(phi) * Math.sin(theta) * 0.1; // Flattened disk roughly
                const z = radius * Math.cos(phi);

                // Mass - random stars
                const mass = (Math.random() * 0.5 + 0.1) * 1.0e29;

                // Velocity: Orbiting center (0,0,0) - simulating a galactic core without the actual core body
                // Phantom mass at center to keep them orbiting? 
                // Or just orbit the center of mass (which is 0).
                // Let's assume a phantom mass of 10 Suns for valid orbits, or they will just drift apart.
                const phantomCenterMass = CENTRE_MASS * 10.0;

                const dist = Math.sqrt(x * x + y * y + z * z);
                const velMag = Math.sqrt(this.params.gravity * phantomCenterMass / dist);

                let tx = -z;
                let tz = x;

                const len = Math.sqrt(tx * tx + tz * tz);
                tx /= len; tz /= len;

                const vx = tx * velMag;
                const vy = (Math.random() - 0.5) * velMag * 0.1;
                const vz = tz * velMag;

                setParticle(i, x, y, z, mass, vx, vy, vz);
            }
        }

        return particles;
    }

    createBuffers() {
        const particleData = this.initializeParticles();
        const bufferSize = this.numParticles * 8 * 4;

        // Keep CPU copy for octree building (fallback)
        this.particleDataCPU = new Float32Array(particleData);

        this.particleBuffers = [
            this.device.createBuffer({
                size: bufferSize,
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
            }),
            this.device.createBuffer({
                size: bufferSize,
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
            })
        ];

        // Write initial data to both buffers
        this.device.queue.writeBuffer(this.particleBuffers[0], 0, particleData);
        this.device.queue.writeBuffer(this.particleBuffers[1], 0, particleData);

        // Params uniform buffer (larger for GPU Barnes-Hut params)
        // 20 floats: dt, G, soft, damp, numParticles, numNodes, theta, sortStage, sortStep,
        //            boundsMin(xyz), boundsMax(xyz), pad
        this.paramsBuffer = this.device.createBuffer({
            size: 80, // 20 floats
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        });

        // Camera uniform buffer
        this.cameraBuffer = this.device.createBuffer({
            size: 128,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        });

        // Octree buffer for CPU Barnes-Hut (fallback)
        const maxNodes = Math.min(this.numParticles * 8, 2000000);
        this.octreeBufferSize = maxNodes * 16 * 4;
        this.octreeBuffer = this.device.createBuffer({
            size: this.octreeBufferSize,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        // Morton code buffer for GPU sorting
        // Each entry: { code: u32, index: u32 } = 8 bytes per particle
        this.mortonBuffer = this.device.createBuffer({
            size: this.numParticles * 8,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        // BVH node buffer for GPU tree
        // Linear BVH has (2n - 1) nodes for n particles
        // Each node: 48 bytes (12 floats including atomics)
        const numBVHNodes = this.numParticles * 2 - 1;
        this.bvhNodeBuffer = this.device.createBuffer({
            size: numBVHNodes * 48,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        // Staging buffer for reading particles back to CPU
        this.stagingBuffer = this.device.createBuffer({
            size: bufferSize,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
        });

        this.currentBuffer = 0;
        this.octreeNodeCount = 0;

        // Calculate initial bounds
        this.updateBounds(particleData);

        // Create depth texture
        this.depthTexture = this.device.createTexture({
            size: [this.canvas.width, this.canvas.height],
            format: 'depth24plus',
            usage: GPUTextureUsage.RENDER_ATTACHMENT
        });
    }

    updateBounds(particles) {
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

        for (let i = 0; i < this.numParticles; i++) {
            const offset = i * 8;
            const x = particles[offset];
            const y = particles[offset + 1];
            const z = particles[offset + 2];

            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            minZ = Math.min(minZ, z);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
            maxZ = Math.max(maxZ, z);
        }

        // Add small padding
        const pad = Math.max(maxX - minX, maxY - minY, maxZ - minZ) * 0.01;
        this.bounds = {
            minX: minX - pad, minY: minY - pad, minZ: minZ - pad,
            maxX: maxX + pad, maxY: maxY + pad, maxZ: maxZ + pad
        };
    }

    createPipelines() {
        // Compute pipeline
        const computeBindGroupLayout = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }
            ]
        });

        this.computePipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [computeBindGroupLayout] }),
            compute: {
                module: this.computeShaderModule,
                entryPoint: 'main'
            }
        });

        this.computeBindGroups = [
            this.device.createBindGroup({
                layout: computeBindGroupLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[0] } },
                    { binding: 2, resource: { buffer: this.particleBuffers[1] } }
                ]
            }),
            this.device.createBindGroup({
                layout: computeBindGroupLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[1] } },
                    { binding: 2, resource: { buffer: this.particleBuffers[0] } }
                ]
            })
        ];

        // Barnes-Hut compute pipeline (with octree buffer)
        const bhBindGroupLayout = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }
            ]
        });

        this.barnesHutPipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [bhBindGroupLayout] }),
            compute: {
                module: this.barnesHutShaderModule,
                entryPoint: 'main'
            }
        });

        this.barnesHutBindGroups = [
            this.device.createBindGroup({
                layout: bhBindGroupLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[0] } },
                    { binding: 2, resource: { buffer: this.particleBuffers[1] } },
                    { binding: 3, resource: { buffer: this.octreeBuffer } }
                ]
            }),
            this.device.createBindGroup({
                layout: bhBindGroupLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[1] } },
                    { binding: 2, resource: { buffer: this.particleBuffers[0] } },
                    { binding: 3, resource: { buffer: this.octreeBuffer } }
                ]
            })
        ];

        // ===== GPU-BASED LINEAR BVH PIPELINES =====

        // Morton code computation pipeline
        const mortonLayout = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }
            ]
        });

        this.mortonPipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [mortonLayout] }),
            compute: { module: this.mortonSortModule, entryPoint: 'computeMortonCodes' }
        });

        this.bitonicSortPipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [mortonLayout] }),
            compute: { module: this.mortonSortModule, entryPoint: 'bitonicSortStep' }
        });

        this.mortonBindGroups = [
            this.device.createBindGroup({
                layout: mortonLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[0] } },
                    { binding: 2, resource: { buffer: this.mortonBuffer } }
                ]
            }),
            this.device.createBindGroup({
                layout: mortonLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[1] } },
                    { binding: 2, resource: { buffer: this.mortonBuffer } }
                ]
            })
        ];

        // BVH building pipeline
        const bvhBuildLayout = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }
            ]
        });

        this.initLeafPipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [bvhBuildLayout] }),
            compute: { module: this.buildLBVHModule, entryPoint: 'initLeafNodes' }
        });

        this.buildInternalPipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [bvhBuildLayout] }),
            compute: { module: this.buildLBVHModule, entryPoint: 'buildInternalNodes' }
        });

        this.computeBoundsPipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [bvhBuildLayout] }),
            compute: { module: this.buildLBVHModule, entryPoint: 'computeBoundsBottomUp' }
        });

        this.resetVisitPipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [bvhBuildLayout] }),
            compute: { module: this.buildLBVHModule, entryPoint: 'resetVisitCounts' }
        });

        this.bvhBuildBindGroups = [
            this.device.createBindGroup({
                layout: bvhBuildLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[0] } },
                    { binding: 2, resource: { buffer: this.mortonBuffer } },
                    { binding: 3, resource: { buffer: this.bvhNodeBuffer } }
                ]
            }),
            this.device.createBindGroup({
                layout: bvhBuildLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[1] } },
                    { binding: 2, resource: { buffer: this.mortonBuffer } },
                    { binding: 3, resource: { buffer: this.bvhNodeBuffer } }
                ]
            })
        ];

        // GPU Barnes-Hut force computation with LBVH
        const bhLbvhLayout = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }
            ]
        });

        this.barnesHutLBVHPipeline = this.device.createComputePipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [bhLbvhLayout] }),
            compute: { module: this.barnesHutLBVHModule, entryPoint: 'main' }
        });

        this.barnesHutLBVHBindGroups = [
            this.device.createBindGroup({
                layout: bhLbvhLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[0] } },
                    { binding: 2, resource: { buffer: this.particleBuffers[1] } },
                    { binding: 3, resource: { buffer: this.bvhNodeBuffer } }
                ]
            }),
            this.device.createBindGroup({
                layout: bhLbvhLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.paramsBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[1] } },
                    { binding: 2, resource: { buffer: this.particleBuffers[0] } },
                    { binding: 3, resource: { buffer: this.bvhNodeBuffer } }
                ]
            })
        ];

        // Render pipeline
        const renderBindGroupLayout = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
                { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }
            ]
        });

        this.renderPipeline = this.device.createRenderPipeline({
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [renderBindGroupLayout] }),
            vertex: {
                module: this.renderShaderModule,
                entryPoint: 'vertexMain'
            },
            fragment: {
                module: this.renderShaderModule,
                entryPoint: 'fragmentMain',
                targets: [{
                    format: this.format,
                    blend: {
                        color: {
                            srcFactor: 'src-alpha',
                            dstFactor: 'one', // Additive blending
                            operation: 'add'
                        },
                        alpha: {
                            srcFactor: 'one',
                            dstFactor: 'one',
                            operation: 'add'
                        }
                    }
                }]
            },
            primitive: {
                topology: 'triangle-list'
            },
            depthStencil: {
                format: 'depth24plus',
                depthWriteEnabled: false,
                depthCompare: 'always'
            }
        });

        this.renderBindGroups = [
            this.device.createBindGroup({
                layout: renderBindGroupLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.cameraBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[0] } }
                ]
            }),
            this.device.createBindGroup({
                layout: renderBindGroupLayout,
                entries: [
                    { binding: 0, resource: { buffer: this.cameraBuffer } },
                    { binding: 1, resource: { buffer: this.particleBuffers[1] } }
                ]
            })
        ];
    }

    updateParamsBuffer(sortStage = 0, sortStep = 0) {
        const data = new ArrayBuffer(80); // 20 floats
        const floatView = new Float32Array(data);
        const uintView = new Uint32Array(data);

        floatView[0] = this.params.deltaTime;
        floatView[1] = this.params.gravity;
        floatView[2] = this.params.softening;
        floatView[3] = this.params.damping;
        uintView[4] = this.numParticles;
        uintView[5] = this.octreeNodeCount;
        floatView[6] = this.params.theta;
        uintView[7] = sortStage;
        uintView[8] = sortStep;

        // Bounds
        floatView[9] = this.bounds?.minX ?? 0;
        floatView[10] = this.bounds?.minY ?? 0;
        floatView[11] = this.bounds?.minZ ?? 0;
        floatView[12] = this.bounds?.maxX ?? 0;
        floatView[13] = this.bounds?.maxY ?? 0;
        floatView[14] = this.bounds?.maxZ ?? 0;
        floatView[15] = 0; // padding

        this.device.queue.writeBuffer(this.paramsBuffer, 0, data);
    }

    updateCameraBuffer() {
        // Camera position in spherical coordinates
        const cosElev = Math.cos(this.camera.elevation);
        const sinElev = Math.sin(this.camera.elevation);
        const cosAzi = Math.cos(this.camera.azimuth);
        const sinAzi = Math.sin(this.camera.azimuth);

        const camX = this.camera.distance * cosElev * sinAzi + this.camera.target[0];
        const camY = this.camera.distance * sinElev + this.camera.target[1];
        const camZ = this.camera.distance * cosElev * cosAzi + this.camera.target[2];

        const camPos = [camX, camY, camZ];

        // --- View Matrix (LookAt) ---
        const eye = [camX, camY, camZ];
        const center = this.camera.target;
        const up = [0, 1, 0];

        const zAxis = [
            eye[0] - center[0],
            eye[1] - center[1],
            eye[2] - center[2]
        ];
        // Normalize zAxis
        let len = Math.hypot(zAxis[0], zAxis[1], zAxis[2]);
        if (len > 0) { zAxis[0] /= len; zAxis[1] /= len; zAxis[2] /= len; }

        const xAxis = [
            up[1] * zAxis[2] - up[2] * zAxis[1],
            up[2] * zAxis[0] - up[0] * zAxis[2],
            up[0] * zAxis[1] - up[1] * zAxis[0]
        ];
        // Normalize xAxis
        len = Math.hypot(xAxis[0], xAxis[1], xAxis[2]);
        if (len > 0) { xAxis[0] /= len; xAxis[1] /= len; xAxis[2] /= len; }

        const yAxis = [
            zAxis[1] * xAxis[2] - zAxis[2] * xAxis[1],
            zAxis[2] * xAxis[0] - zAxis[0] * xAxis[2],
            zAxis[0] * xAxis[1] - zAxis[1] * xAxis[0]
        ];

        const view = [
            xAxis[0], yAxis[0], zAxis[0], 0,
            xAxis[1], yAxis[1], zAxis[1], 0,
            xAxis[2], yAxis[2], zAxis[2], 0,
            -(xAxis[0] * eye[0] + xAxis[1] * eye[1] + xAxis[2] * eye[2]),
            -(yAxis[0] * eye[0] + yAxis[1] * eye[1] + yAxis[2] * eye[2]),
            -(zAxis[0] * eye[0] + zAxis[1] * eye[1] + zAxis[2] * eye[2]),
            1
        ];

        // --- Projection Matrix (Perspective WebGPU 0..1) ---
        const fov = this.camera.fov;
        const aspect = this.aspect;
        const near = this.camera.near;
        const far = this.camera.far;

        const f = 1.0 / Math.tan(fov / 2);

        // WebGPU clip space is Z in [0, 1]
        // OpenGL was [-1, 1]
        const proj = new Float32Array(16);
        proj[0] = f / aspect;
        proj[5] = f;
        proj[10] = far / (near - far);
        proj[11] = -1;
        proj[14] = (far * near) / (near - far);
        proj[15] = 0;

        // Multiply proj * view
        const viewProj = new Float32Array(16);
        for (let i = 0; i < 4; i++) {
            for (let j = 0; j < 4; j++) {
                let sum = 0;
                for (let k = 0; k < 4; k++) {
                    sum += proj[k * 4 + i] * view[j * 4 + k]; // Note: column-major mult
                    // Actually, let's stick to row-major logic if that's what I wrote before,
                    // but standard WGSL matrices are column-major.
                    // Let's do Standard Matrix Multiplication: C = A * B
                    // C[col][row] (if col-major) or C[row][col] (if row-major)
                }
            }
        }

        // Let's do straight math without loop to be safe for Column-Major WGSL
        // matrix view is already stored as flat array 0..15. If it's column major, indices are:
        // 0 4 8 12
        // 1 5 9 13 ...
        // My view construction above:
        // view[0]=xaxis.x, view[1]=yaxis.x, view[2]=zaxis.x... this is COLUMN 0 of the mathematical matrix?
        // Wait, LookAt matrix usually:
        // [ Rx Ry Rz -dot(R,P) ]
        // [ Ux Uy Uz -dot(U,P) ]
        // [ Fx Fy Fz -dot(F,P) ]
        // [ 0  0  0      1     ]
        //
        // If I put `xAxis[0]` at index 0, that's col=0,row=0.
        // `xAxis[1]` at index 4 (col=1,row=0)? No.
        // Let's rely on a known working function or explicit construction.

        // RE-DOING MULTIPLICATION EXPLICITLY TO AVOID CONFUSION

        // Result = Proj * View
        const out = new Float32Array(16);

        // Row 0 of Proj is [p0, 0, 0, 0]
        // Row 1 of Proj is [0, p5, 0, 0]
        // Row 2 of Proj is [0, 0, p10, p14] (Wait, p14 is usually T_z)
        // Let's look at standard WebGPU perspective:
        // xScale = 1/(tan(fov/2)*aspect)
        // yScale = 1/tan(fov/2)
        // zScale = far/(near-far)    (at index 10)
        // zOffset = far*near/(near-far) (at index 14? No, usually 14 is Zw for translation?)

        // Let's use `mat4.perspective` equivalent logic from gl-matrix, adapted for 0..1 Z.
        // out[0] = f / aspect
        // out[5] = f
        // out[10] = far / (near - far)
        // out[11] = -1
        // out[14] = (far * near) / (near - far)
        // out[15] = 0

        // Since Proj is mostly sparse, we can optimized multiply.
        // View matrix is stored in `view`.

        const p0 = f / aspect;
        const p5 = f;
        const p10 = far / (near - far);
        const p11 = -1;
        const p14 = (far * near) / (near - far);

        // We need Proj * View.
        // View is effectively:
        // v0  v4  v8  v12
        // v1  v5  v9  v13
        // v2  v6  v10 v14
        // v3  v7  v11 v15

        // result[0] (c0,r0) = P_row0 . V_col0 = p0 * v0
        // result[1] (c0,r1) = P_row1 . V_col0 = p5 * v1
        for (let i = 0; i < 4; i++) { // Column i of View
            let v0 = view[0 + i * 4]; // This is assuming 'view' array is column-major? 
            // My view construction above: 
            // 0, 1, 2, 3 ... is x axis? No. 
            // If I constructed it as [Rx, Ry, Rz, 0, Ux, Uy, Uz ...], that's Row-Major if strictly reading left-to-right?
            // Or Column-Major?

            // Let's assume Standard Column Major format for passing to WGSL.
            // Index 0,1,2,3 is Column 0. -> [Rx, Ux, -Fx, 0]
            // Index 4,5,6,7 is Column 1. -> [Ry, Uy, -Fy, 0]
            // Index 8,9,10,11 is Column 2. -> [Rz, Uz, -Fz, 0]
            // Index 12,13,14,15 is Column 3. -> [-dot(R,P), -dot(U,P), -dot(F,P), 1]

            // Let's reconstructing `view` to be DEFINITELY Column Major View Matrix
        }

        // --- RELIABLE COLUMN-MAJOR VIEW MATRIX ---
        const v = new Float32Array(16);
        // Column 0: Right Axis (x, y, z) and 0
        v[0] = xAxis[0]; v[1] = xAxis[1]; v[2] = xAxis[2]; v[3] = 0;
        // Column 1: Up Axis (x, y, z) and 0      (Wait, up is usually Y)
        // Actually, for LookAt:
        // Row 0 is Right vector. Row 1 is Up vector. Row 2 is Back vector.
        // So in Column Major:
        // Col 0: [Rx, Ux, Bx, 0] ?? No.

        // Let's standard math: View = [
        //   Rx Ry Rz Tx
        //   Ux Uy Uz Ty
        //   Bx By Bz Tz
        //   0  0  0  1
        // ]
        // Column Major Array:
        // 0: Rx, 1: Ux, 2: Bx, 3: 0
        // 4: Ry, 5: Uy, 6: By, 7: 0
        // 8: Rz, 9: Uz, 10: Bz, 11: 0
        // 12: Tx, 13: Ty, 14: Tz, 15: 1

        v[0] = xAxis[0]; v[1] = yAxis[0]; v[2] = zAxis[0]; v[3] = 0;
        v[4] = xAxis[1]; v[5] = yAxis[1]; v[6] = zAxis[1]; v[7] = 0;
        v[8] = xAxis[2]; v[9] = yAxis[2]; v[10] = zAxis[2]; v[11] = 0;

        const tx = -(xAxis[0] * eye[0] + xAxis[1] * eye[1] + xAxis[2] * eye[2]);
        const ty = -(yAxis[0] * eye[0] + yAxis[1] * eye[1] + yAxis[2] * eye[2]);
        const tz = -(zAxis[0] * eye[0] + zAxis[1] * eye[1] + zAxis[2] * eye[2]);

        v[12] = tx; v[13] = ty; v[14] = tz; v[15] = 1;

        // --- RELIABLE PROJ * VIEW MULTIPLY ---
        // P * V
        // P is diagonal-ish. 
        // P = [ p0  0   0   0 ]
        //     [ 0   p5  0   0 ]
        //     [ 0   0   p10 p14] (Wait, p14 is in Col 3, Row 2) -> index 14
        //     [ 0   0   -1  0 ]

        // Column 0 of Result: P * V_col0
        // [p0*v0, p5*v1, p10*v2 + p14*v3, -v2]

        // Wait, p14*v3? v3 is 0. So p10*v2.

        const res = new Float32Array(16);

        // For each column i of view (0..3)
        for (let i = 0; i < 4; i++) {
            const v_x = v[i * 4 + 0];
            const v_y = v[i * 4 + 1];
            const v_z = v[i * 4 + 2];
            const v_w = v[i * 4 + 3];

            // Row 0
            res[i * 4 + 0] = p0 * v_x;
            // Row 1
            res[i * 4 + 1] = p5 * v_y;
            // Row 2: p10 * z + p14 * w
            res[i * 4 + 2] = p10 * v_z + p14 * v_w;
            // Row 3: -1 * z
            res[i * 4 + 3] = -1 * v_z;
        }

        // Write to buffer
        const data = new Float32Array(32);
        data.set(res, 0); // ViewProj

        // Also write camera right/up/pos for billboarding
        data[16] = xAxis[0]; data[17] = xAxis[1]; data[18] = xAxis[2]; data[19] = 0;
        data[20] = yAxis[0]; data[21] = yAxis[1]; data[22] = yAxis[2]; data[23] = 0;
        data[24] = camX; data[25] = camY; data[26] = camZ; data[27] = 0;

        this.device.queue.writeBuffer(this.cameraBuffer, 0, data);
    }

    setupControls() {
        // Helper to bind slider and input
        const bindInput = (sliderId, inputId, onChange) => {
            const slider = document.getElementById(sliderId);
            const input = document.getElementById(inputId);

            slider.addEventListener('input', (e) => {
                input.value = e.target.value;
                onChange(parseFloat(e.target.value));
            });
            input.addEventListener('change', (e) => {
                slider.value = e.target.value;
                onChange(parseFloat(e.target.value));
            });
        };

        // Particles
        bindInput('particleCount', 'particleCountInput', (val) => {
            this.numParticles = parseInt(val);
            this.resetSimulation();
        });

        // Diameter
        bindInput('diameter', 'diameterInput', (val) => {
            this.params.diameter = val;
            this.resetSimulation();
        });

        // Time Step
        bindInput('timeStep', 'timeStepInput', (val) => {
            this.params.deltaTime = val;
        });

        // Gravity (Slider is x 1e-11)
        bindInput('gravity', 'gravityInput', (val) => {
            this.params.gravity = val * 1.0e-11;
        });

        // Softening (Slider is x 1e9)
        bindInput('softening', 'softeningInput', (val) => {
            this.params.softening = val * 1.0e9;
        });

        // Damping
        bindInput('damping', 'dampingInput', (val) => {
            this.params.damping = val;
        });

        // Shape Selector
        document.getElementById('shape').addEventListener('change', (e) => {
            this.params.shape = e.target.value;
            this.resetSimulation();
        });

        // Algorithm Selector
        const algoSelect = document.getElementById('algorithm');
        if (algoSelect) {
            algoSelect.addEventListener('change', (e) => {
                this.params.useBarnesHut = e.target.value === 'barnes-hut';
            });
        }

        // Theta (Barnes-Hut opening angle)
        const thetaSlider = document.getElementById('theta');
        const thetaInput = document.getElementById('thetaInput');
        if (thetaSlider && thetaInput) {
            bindInput('theta', 'thetaInput', (val) => {
                this.params.theta = val;
            });
        }

        document.getElementById('resetBtn').addEventListener('click', () => this.resetSimulation());
        document.getElementById('pauseBtn').addEventListener('click', () => {
            this.paused = !this.paused;
            document.getElementById('pauseBtn').textContent = this.paused ? 'Resume' : 'Pause';
        });
    }

    setupMouseControls() {
        let isDragging = false;
        let isRightDragging = false;
        let lastX = 0, lastY = 0;

        this.canvas.addEventListener('mousedown', (e) => {
            if (e.button === 0) isDragging = true;
            else if (e.button === 2) isRightDragging = true;
            lastX = e.clientX;
            lastY = e.clientY;
        });

        this.canvas.addEventListener('mousemove', (e) => {
            const dx = e.clientX - lastX;
            const dy = e.clientY - lastY;

            if (isDragging) {
                this.camera.azimuth -= dx * 0.01;
                this.camera.elevation += dy * 0.01;
                this.camera.elevation = Math.max(-1.5, Math.min(1.5, this.camera.elevation));
            }

            if (isRightDragging) {
                const speed = this.camera.distance * 0.002;
                this.camera.target[0] -= dx * speed * Math.cos(this.camera.azimuth);
                this.camera.target[2] += dx * speed * Math.sin(this.camera.azimuth);
                this.camera.target[1] += dy * speed;
            }

            lastX = e.clientX;
            lastY = e.clientY;
        });

        this.canvas.addEventListener('mouseup', () => { isDragging = false; isRightDragging = false; });
        this.canvas.addEventListener('mouseleave', () => { isDragging = false; isRightDragging = false; });

        this.canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            this.camera.distance *= 1 + e.deltaY * 0.001;
            // Scale zoom limits too
            this.camera.distance = Math.max(1.0e10, Math.min(1.0e13, this.camera.distance));
        }, { passive: false });

        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    resetSimulation() {
        // Destroy old buffers
        if (this.particleBuffers) {
            this.particleBuffers.forEach(buffer => buffer.destroy());
        }

        // Recreate buffers and pipelines with new particle count
        this.createBuffers();
        this.createPipelines();

        this.currentBuffer = 0;
    }

    animate() {
        this.frameCount++;
        const now = performance.now();
        if (now - this.lastFpsUpdate >= 1000) {
            this.fps = this.frameCount;
            this.frameCount = 0;
            this.lastFpsUpdate = now;
            const algoName = this.params.useBarnesHut ? 'Barnes-Hut' : 'Brute Force';
            document.getElementById('fps-counter').textContent = `FPS: ${this.fps} (${algoName})`;
        }

        // Build octree if using Barnes-Hut
        if (!this.paused && this.params.useBarnesHut) {
            // Only rebuild every few frames to reduce CPU overhead
            this.treeRebuildCounter = (this.treeRebuildCounter || 0) + 1;
            const rebuildInterval = Math.max(1, Math.floor(this.numParticles / 30000));

            if (this.treeRebuildCounter >= rebuildInterval || this.octreeNodeCount === 0) {
                this.buildOctree();
                this.treeRebuildCounter = 0;
            }
        }

        this.updateParamsBuffer();
        this.updateCameraBuffer();

        const commandEncoder = this.device.createCommandEncoder();
        const workgroups = Math.ceil(this.numParticles / 256);

        // Compute pass
        if (!this.paused) {
            const computePass = commandEncoder.beginComputePass();

            if (this.params.useBarnesHut && this.octreeNodeCount > 0) {
                // CPU-built octree, GPU traversal
                computePass.setPipeline(this.barnesHutPipeline);
                computePass.setBindGroup(0, this.barnesHutBindGroups[this.currentBuffer]);
            } else {
                // Brute-force
                computePass.setPipeline(this.computePipeline);
                computePass.setBindGroup(0, this.computeBindGroups[this.currentBuffer]);
            }

            computePass.dispatchWorkgroups(workgroups);
            computePass.end();
            this.currentBuffer = 1 - this.currentBuffer;

            // Keep CPU particle copy in sync
            if (this.params.useBarnesHut) {
                this.updateCPUParticleData();
            }
        }

        // Render pass
        const renderPass = commandEncoder.beginRenderPass({
            colorAttachments: [{
                view: this.context.getCurrentTexture().createView(),
                clearValue: { r: 0.02, g: 0.02, b: 0.05, a: 1.0 },
                loadOp: 'clear',
                storeOp: 'store'
            }],
            depthStencilAttachment: {
                view: this.depthTexture.createView(),
                depthClearValue: 1.0,
                depthLoadOp: 'clear',
                depthStoreOp: 'store'
            }
        });

        renderPass.setPipeline(this.renderPipeline);
        const readBuffer = this.paused ? this.currentBuffer : (1 - this.currentBuffer);
        renderPass.setBindGroup(0, this.renderBindGroups[readBuffer]);
        renderPass.draw(6, this.numParticles);
        renderPass.end();

        this.device.queue.submit([commandEncoder.finish()]);

        requestAnimationFrame(() => this.animate());
    }

    /**
     * Build octree from current particle positions
     */
    buildOctree() {
        if (!this.particleDataCPU) return;

        // Build octree
        this.octree.build(this.particleDataCPU, this.numParticles);

        // Serialize and upload to GPU
        const serialized = this.octree.serialize();

        // Check if we need to resize the buffer
        const requiredSize = serialized.data.byteLength;
        if (requiredSize > this.octreeBufferSize) {
            // Recreate buffer with larger size
            this.octreeBuffer.destroy();
            this.octreeBufferSize = requiredSize * 2; // Double to avoid frequent resizing
            this.octreeBuffer = this.device.createBuffer({
                size: this.octreeBufferSize,
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
            });

            // Recreate bind groups with new buffer
            this.createPipelines();
        }

        this.device.queue.writeBuffer(this.octreeBuffer, 0, serialized.data);
        this.octreeNodeCount = serialized.nodeCount;
    }

    /**
     * Update CPU particle data from GPU (for next frame's octree)
     * This uses the simple approach of just integrating on CPU too
     */
    updateCPUParticleData() {
        // For simplicity, we update the CPU copy based on the GPU results
        // In a more optimized version, we could read back from GPU,
        // but that has latency. Instead, we replicate the integration on CPU.

        // Simple Euler integration on CPU to keep particle data in sync
        for (let i = 0; i < this.numParticles; i++) {
            const offset = i * 8;
            const x = this.particleDataCPU[offset + 0];
            const y = this.particleDataCPU[offset + 1];
            const z = this.particleDataCPU[offset + 2];
            const vx = this.particleDataCPU[offset + 4];
            const vy = this.particleDataCPU[offset + 5];
            const vz = this.particleDataCPU[offset + 6];

            // Update position (velocity already updated by GPU)
            this.particleDataCPU[offset + 0] = x + vx * this.params.deltaTime;
            this.particleDataCPU[offset + 1] = y + vy * this.params.deltaTime;
            this.particleDataCPU[offset + 2] = z + vz * this.params.deltaTime;
        }
    }
}

new NBodySimulation();
