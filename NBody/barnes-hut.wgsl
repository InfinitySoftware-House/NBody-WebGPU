// Barnes-Hut Compute Shader
// Traverses octree to compute gravitational forces in O(n log n)

struct Params {
    deltaTime: f32,
    gravity: f32,
    softening: f32,
    damping: f32,
    numParticles: u32,
    numNodes: u32,
    theta: f32,
    _pad: u32,
}

struct Particle {
    position: vec3<f32>,
    mass: f32,
    velocity: vec3<f32>,
    _pad: f32,
}

// Octree node structure (matches JavaScript serialization)
// 16 floats = 64 bytes per node
struct OctreeNode {
    centerOfMass: vec3<f32>,  // [0-2]
    totalMass: f32,           // [3]
    center: vec3<f32>,        // [4-6]
    halfSize: f32,            // [7]
    children: array<i32, 8>,  // [8-15] Child indices (-1 = no child)
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> particlesIn: array<Particle>;
@group(0) @binding(2) var<storage, read_write> particlesOut: array<Particle>;
@group(0) @binding(3) var<storage, read> octreeData: array<f32>;

// Read octree node from flat buffer
fn readNode(nodeIndex: u32) -> OctreeNode {
    var node: OctreeNode;
    let offset = nodeIndex * 16u;
    
    node.centerOfMass = vec3<f32>(
        octreeData[offset + 0u],
        octreeData[offset + 1u],
        octreeData[offset + 2u]
    );
    node.totalMass = octreeData[offset + 3u];
    
    node.center = vec3<f32>(
        octreeData[offset + 4u],
        octreeData[offset + 5u],
        octreeData[offset + 6u]
    );
    node.halfSize = octreeData[offset + 7u];
    
    // Read child indices (stored as floats, interpret as ints)
    node.children[0] = i32(octreeData[offset + 8u]);
    node.children[1] = i32(octreeData[offset + 9u]);
    node.children[2] = i32(octreeData[offset + 10u]);
    node.children[3] = i32(octreeData[offset + 11u]);
    node.children[4] = i32(octreeData[offset + 12u]);
    node.children[5] = i32(octreeData[offset + 13u]);
    node.children[6] = i32(octreeData[offset + 14u]);
    node.children[7] = i32(octreeData[offset + 15u]);
    
    return node;
}

// Check if node is a leaf (no children)
fn isLeaf(node: OctreeNode) -> bool {
    return node.children[0] < 0 && node.children[1] < 0 &&
           node.children[2] < 0 && node.children[3] < 0 &&
           node.children[4] < 0 && node.children[5] < 0 &&
           node.children[6] < 0 && node.children[7] < 0;
}

// Compute acceleration from a single mass source
fn computeAcceleration(myPos: vec3<f32>, otherPos: vec3<f32>, otherMass: f32, softeningSq: f32) -> vec3<f32> {
    let r = otherPos - myPos;
    let distSq = dot(r, r) + softeningSq;
    let dist = sqrt(distSq);
    let invDist3 = 1.0 / (distSq * dist);
    
    return r * (params.gravity * otherMass * invDist3);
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
    
    // Stack for tree traversal (no recursion in WGSL)
    var stack: array<u32, 64>;
    var stackPtr: u32 = 0u;
    
    // Push root node (index 0)
    if (params.numNodes > 0u) {
        stack[0] = 0u;
        stackPtr = 1u;
    }
    
    // Traverse octree
    while (stackPtr > 0u) {
        stackPtr = stackPtr - 1u;
        let nodeIdx = stack[stackPtr];
        
        let node = readNode(nodeIdx);
        
        // Skip empty nodes
        if (node.totalMass <= 0.0) {
            continue;
        }
        
        // Calculate distance to node's center of mass
        let r = node.centerOfMass - myPos;
        let distSq = dot(r, r);
        
        // Skip if distance is essentially zero (same position as particle)
        if (distSq < softeningSq * 0.01) {
            // We're inside this node, need to go deeper if not a leaf
            if (!isLeaf(node)) {
                for (var i = 0u; i < 8u; i = i + 1u) {
                    let childIdx = node.children[i];
                    if (childIdx >= 0 && stackPtr < 63u) {
                        stack[stackPtr] = u32(childIdx);
                        stackPtr = stackPtr + 1u;
                    }
                }
            }
            continue;
        }
        
        // Barnes-Hut criterion: s/d < theta
        // s = cell size (2 * halfSize), d = distance
        // (s/d)^2 < theta^2  =>  s^2 < theta^2 * d^2
        let cellSizeSq = 4.0 * node.halfSize * node.halfSize;
        
        if (isLeaf(node) || cellSizeSq < thetaSq * distSq) {
            // Node is far enough or is a leaf - treat as single body
            acceleration += computeAcceleration(myPos, node.centerOfMass, node.totalMass, softeningSq);
        } else {
            // Node is too close - recurse into children
            for (var i = 0u; i < 8u; i = i + 1u) {
                let childIdx = node.children[i];
                if (childIdx >= 0 && stackPtr < 63u) {
                    stack[stackPtr] = u32(childIdx);
                    stackPtr = stackPtr + 1u;
                }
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
