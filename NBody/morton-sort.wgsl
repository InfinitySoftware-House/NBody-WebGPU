// GPU-based Morton Code computation and Bitonic Sort for Barnes-Hut
// This enables fully GPU tree construction

struct Params {
    deltaTime: f32,
    gravity: f32,
    softening: f32,
    damping: f32,
    numParticles: u32,
    numNodes: u32,
    theta: f32,
    sortStage: u32,      // Current stage of bitonic sort
    sortStep: u32,       // Current step within stage
    boundsMinX: f32,
    boundsMinY: f32,
    boundsMinZ: f32,
    boundsMaxX: f32,
    boundsMaxY: f32,
    boundsMaxZ: f32,
    _pad: f32,
}

struct Particle {
    position: vec3<f32>,
    mass: f32,
    velocity: vec3<f32>,
    _pad: f32,
}

struct MortonEntry {
    code: u32,
    index: u32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> mortonCodes: array<MortonEntry>;

// Expand 10-bit integer to 30 bits by inserting 2 zeros before each bit
fn expandBits(v: u32) -> u32 {
    var x = v & 0x3FFu; // Only use 10 bits
    x = (x | (x << 16u)) & 0x030000FFu;
    x = (x | (x << 8u)) & 0x0300F00Fu;
    x = (x | (x << 4u)) & 0x030C30C3u;
    x = (x | (x << 2u)) & 0x09249249u;
    return x;
}

// Compute 30-bit Morton code from 3D normalized coordinates (0-1023 each)
fn mortonCode3D(x: u32, y: u32, z: u32) -> u32 {
    return (expandBits(z) << 2u) | (expandBits(y) << 1u) | expandBits(x);
}

@compute @workgroup_size(256)
fn computeMortonCodes(@builtin(global_invocation_id) globalId: vec3<u32>) {
    let idx = globalId.x;
    if (idx >= params.numParticles) {
        return;
    }
    
    let particle = particles[idx];
    
    // Normalize position to 0-1 range based on bounds
    let rangeX = params.boundsMaxX - params.boundsMinX;
    let rangeY = params.boundsMaxY - params.boundsMinY;
    let rangeZ = params.boundsMaxZ - params.boundsMinZ;
    let maxRange = max(max(rangeX, rangeY), rangeZ);
    
    // Avoid division by zero
    let invRange = select(1.0 / maxRange, 0.0, maxRange < 1e-10);
    
    let normX = clamp((particle.position.x - params.boundsMinX) * invRange, 0.0, 1.0);
    let normY = clamp((particle.position.y - params.boundsMinY) * invRange, 0.0, 1.0);
    let normZ = clamp((particle.position.z - params.boundsMinZ) * invRange, 0.0, 1.0);
    
    // Convert to 10-bit integers (0-1023)
    let ix = u32(normX * 1023.0);
    let iy = u32(normY * 1023.0);
    let iz = u32(normZ * 1023.0);
    
    // Compute Morton code
    let code = mortonCode3D(ix, iy, iz);
    
    mortonCodes[idx].code = code;
    mortonCodes[idx].index = idx;
}

// Bitonic sort step - compare and swap
@compute @workgroup_size(256)
fn bitonicSortStep(@builtin(global_invocation_id) globalId: vec3<u32>) {
    let idx = globalId.x;
    if (idx >= params.numParticles) {
        return;
    }
    
    let stage = params.sortStage;
    let step = params.sortStep;
    
    // Calculate partner index for this comparison
    let pairDistance = 1u << step;
    let blockSize = 1u << (stage + 1u);
    
    let blockIdx = idx / blockSize;
    let posInBlock = idx % blockSize;
    
    // Determine if we're in ascending or descending phase
    let ascending = (blockIdx % 2u) == 0u;
    
    // Calculate partner
    let halfBlock = blockSize >> 1u;
    var partner: u32;
    
    if (step == stage) {
        // First step of stage: compare with partner at distance pairDistance
        if (posInBlock < halfBlock) {
            partner = idx + pairDistance;
        } else {
            partner = idx - pairDistance;
        }
    } else {
        // Subsequent steps: butterfly pattern
        let mask = pairDistance;
        partner = idx ^ mask;
    }
    
    // Only process if we're the "lower" index in the pair
    if (idx > partner || partner >= params.numParticles) {
        return;
    }
    
    let a = mortonCodes[idx];
    let b = mortonCodes[partner];
    
    // Determine if we should swap based on ascending/descending
    var shouldSwap: bool;
    if (ascending) {
        shouldSwap = a.code > b.code;
    } else {
        shouldSwap = a.code < b.code;
    }
    
    if (shouldSwap) {
        mortonCodes[idx] = b;
        mortonCodes[partner] = a;
    }
}
