// Barnes-Hut force computation using GPU-built Linear BVH
// Traverses the BVH to compute gravitational forces

struct Params {
    deltaTime: f32,
    gravity: f32,
    softening: f32,
    damping: f32,
    numParticles: u32,
    numNodes: u32,
    theta: f32,
    sortStage: u32,
    sortStep: u32,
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

struct BVHNode {
    centerOfMass: vec3<f32>,
    totalMass: f32,
    childLeft: i32,
    childRight: i32,
    parent: i32,
    isLeaf: u32,
    rangeLeft: u32,
    rangeRight: u32,
    visitCount: u32,  // Not atomic in read-only access
    _pad: u32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> particlesIn: array<Particle>;
@group(0) @binding(2) var<storage, read_write> particlesOut: array<Particle>;
@group(0) @binding(3) var<storage, read> bvhNodes: array<BVHNode>;

// Compute acceleration from a single mass source
fn computeAcceleration(myPos: vec3<f32>, otherPos: vec3<f32>, otherMass: f32, softeningSq: f32) -> vec3<f32> {
    let r = otherPos - myPos;
    let distSq = dot(r, r) + softeningSq;
    let dist = sqrt(distSq);
    let invDist3 = 1.0 / (distSq * dist);
    
    return r * (params.gravity * otherMass * invDist3);
}

// Estimate node size based on range of leaves it covers
fn estimateNodeSize(node: BVHNode) -> f32 {
    // Use the bounding box diagonal as an estimate
    // Since we don't store full bounding boxes, estimate from leaf range
    let numLeaves = node.rangeRight - node.rangeLeft + 1u;
    
    // Estimate size based on fraction of total space covered
    let totalRange = params.boundsMaxX - params.boundsMinX;
    let sizeFraction = f32(numLeaves) / f32(params.numParticles);
    
    // Cube root since we're in 3D
    return totalRange * pow(sizeFraction, 0.333);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) globalId: vec3<u32>) {
    let idx = globalId.x;
    
    if (idx >= params.numParticles) {
        return;
    }
    
    let particle = particlesIn[idx];
    let myPos = particle.position;
    
    var acceleration = vec3<f32>(0.0, 0.0, 0.0);
    let softeningSq = params.softening * params.softening;
    let thetaSq = params.theta * params.theta;
    
    let numInternal = params.numParticles - 1u;
    let numNodes = params.numParticles * 2u - 1u;
    
    // Stack for tree traversal
    var stack: array<u32, 64>;
    var stackPtr: u32 = 0u;
    
    // Start at root (index 0)
    if (params.numParticles > 1u) {
        stack[0] = 0u;
        stackPtr = 1u;
    } else if (params.numParticles == 1u) {
        // Single particle - just compute self-interaction (which is 0)
        // Nothing to do
    }
    
    while (stackPtr > 0u) {
        stackPtr -= 1u;
        let nodeIdx = stack[stackPtr];
        
        if (nodeIdx >= numNodes) {
            continue;
        }
        
        let node = bvhNodes[nodeIdx];
        
        // Skip empty mass
        if (node.totalMass <= 0.0) {
            continue;
        }
        
        // Skip self for leaf nodes
        if (node.isLeaf == 1u) {
            let particleIdx = u32(node.childLeft);
            if (particleIdx == idx) {
                continue;
            }
            // Leaf node - compute direct force
            acceleration += computeAcceleration(myPos, node.centerOfMass, node.totalMass, softeningSq);
            continue;
        }
        
        // Internal node - check Barnes-Hut criterion
        let r = node.centerOfMass - myPos;
        let distSq = dot(r, r);
        
        // Estimate node size
        let nodeSize = estimateNodeSize(node);
        let nodeSizeSq = nodeSize * nodeSize;
        
        // If very close (inside the node region), always recurse
        if (distSq < softeningSq * 0.01) {
            // Push children
            if (node.childLeft >= 0 && stackPtr < 63u) {
                stack[stackPtr] = u32(node.childLeft);
                stackPtr += 1u;
            }
            if (node.childRight >= 0 && stackPtr < 63u) {
                stack[stackPtr] = u32(node.childRight);
                stackPtr += 1u;
            }
            continue;
        }
        
        // Barnes-Hut criterion: (size/distance)^2 < theta^2
        if (nodeSizeSq < thetaSq * distSq) {
            // Far enough - use center of mass approximation
            acceleration += computeAcceleration(myPos, node.centerOfMass, node.totalMass, softeningSq);
        } else {
            // Too close - recurse into children
            if (node.childLeft >= 0 && stackPtr < 63u) {
                stack[stackPtr] = u32(node.childLeft);
                stackPtr += 1u;
            }
            if (node.childRight >= 0 && stackPtr < 63u) {
                stack[stackPtr] = u32(node.childRight);
                stackPtr += 1u;
            }
        }
    }
    
    // Leapfrog integration
    var newVelocity = particle.velocity + acceleration * params.deltaTime;
    newVelocity *= params.damping;
    
    let newPosition = particle.position + newVelocity * params.deltaTime;
    
    // Write output
    particlesOut[idx].position = newPosition;
    particlesOut[idx].mass = particle.mass;
    particlesOut[idx].velocity = newVelocity;
    particlesOut[idx]._pad = 0.0;
}
