// GPU-based Linear BVH Construction using Karras algorithm
// Builds tree structure from sorted Morton codes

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

struct MortonEntry {
    code: u32,
    index: u32,
}

// BVH Node for Linear BVH
// Internal nodes: childLeft, childRight are node indices
// Leaf nodes: childLeft = particle index, childRight = -1
struct BVHNode {
    // Bounding box / center of mass data
    centerOfMass: vec3<f32>,
    totalMass: f32,
    
    // Tree structure
    childLeft: i32,      // Left child or particle index for leaves
    childRight: i32,     // Right child or -1 for leaves
    parent: i32,         // Parent node index
    isLeaf: u32,         // 1 if leaf, 0 if internal
    
    // For traversal
    rangeLeft: u32,      // Leftmost leaf index in subtree
    rangeRight: u32,     // Rightmost leaf index in subtree
    visitCount: atomic<u32>, // For bottom-up traversal
    _pad: u32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;
@group(0) @binding(2) var<storage, read> mortonCodes: array<MortonEntry>;
@group(0) @binding(3) var<storage, read_write> bvhNodes: array<BVHNode>;

// Count leading zeros
fn clz(x: u32) -> u32 {
    if (x == 0u) { return 32u; }
    var n = 0u;
    var val = x;
    if (val <= 0x0000FFFFu) { n += 16u; val <<= 16u; }
    if (val <= 0x00FFFFFFu) { n += 8u; val <<= 8u; }
    if (val <= 0x0FFFFFFFu) { n += 4u; val <<= 4u; }
    if (val <= 0x3FFFFFFFu) { n += 2u; val <<= 2u; }
    if (val <= 0x7FFFFFFFu) { n += 1u; }
    return n;
}

// Find length of common prefix between Morton codes at indices i and j
fn commonPrefixLength(i: i32, j: i32, numLeaves: u32) -> i32 {
    if (j < 0 || u32(j) >= numLeaves) {
        return -1;
    }
    
    let codeI = mortonCodes[u32(i)].code;
    let codeJ = mortonCodes[u32(j)].code;
    
    if (codeI == codeJ) {
        // If codes are identical, use indices as tiebreaker
        let xorVal = u32(i) ^ u32(j);
        return i32(32u - clz(xorVal)) + 32;
    }
    
    return i32(32u - clz(codeI ^ codeJ));
}

// Build internal nodes using Karras algorithm
// Each internal node i covers leaves in range [i, i+1] to form a proper tree
@compute @workgroup_size(256)
fn buildInternalNodes(@builtin(global_invocation_id) globalId: vec3<u32>) {
    let idx = globalId.x;
    let numLeaves = params.numParticles;
    let numInternal = numLeaves - 1u;
    
    if (idx >= numInternal) {
        return;
    }
    
    let i = i32(idx);
    
    // Determine direction of the range
    let prefixPrev = commonPrefixLength(i, i - 1, numLeaves);
    let prefixNext = commonPrefixLength(i, i + 1, numLeaves);
    let d = select(-1, 1, prefixNext > prefixPrev);
    
    // Compute the upper bound for node's range
    let minPrefix = commonPrefixLength(i, i - d, numLeaves);
    var lMax = 2;
    
    while (commonPrefixLength(i, i + lMax * d, numLeaves) > minPrefix) {
        lMax *= 2;
    }
    
    // Binary search to find the actual range
    var l = 0;
    var t = lMax >> 1;
    while (t >= 1) {
        if (commonPrefixLength(i, i + (l + t) * d, numLeaves) > minPrefix) {
            l += t;
        }
        t >>= 1;
    }
    
    let j = i + l * d;
    
    // Find the split position
    let nodePrefix = commonPrefixLength(i, j, numLeaves);
    var s = 0;
    var divider = 2;
    t = (l + divider - 1) / divider;
    
    while (t >= 1) {
        let newS = s + t;
        if (newS <= l) {
            let splitPrefix = commonPrefixLength(i, i + newS * d, numLeaves);
            if (splitPrefix > nodePrefix) {
                s = newS;
            }
        }
        divider *= 2;
        t = (l + divider - 1) / divider;
    }
    
    let split = i + s * d + min(d, 0);
    
    // Determine children
    let rangeMin = min(i, j);
    let rangeMax = max(i, j);
    
    var leftChild: i32;
    var rightChild: i32;
    
    // Left child
    if (rangeMin == split) {
        // Left child is a leaf
        leftChild = i32(numInternal + u32(split)); // Leaf nodes come after internal nodes
    } else {
        leftChild = split;
    }
    
    // Right child  
    if (rangeMax == split + 1) {
        // Right child is a leaf
        rightChild = i32(numInternal + u32(split + 1));
    } else {
        rightChild = split + 1;
    }
    
    // Store internal node
    bvhNodes[idx].childLeft = leftChild;
    bvhNodes[idx].childRight = rightChild;
    bvhNodes[idx].rangeLeft = u32(rangeMin);
    bvhNodes[idx].rangeRight = u32(rangeMax);
    bvhNodes[idx].isLeaf = 0u;
    bvhNodes[idx].totalMass = 0.0;
    
    // Set parent pointers for children
    if (u32(leftChild) < numInternal) {
        bvhNodes[u32(leftChild)].parent = i32(idx);
    } else {
        bvhNodes[u32(leftChild)].parent = i32(idx);
    }
    
    if (u32(rightChild) < numInternal) {
        bvhNodes[u32(rightChild)].parent = i32(idx);
    } else {
        bvhNodes[u32(rightChild)].parent = i32(idx);
    }
}

// Initialize leaf nodes with particle data
@compute @workgroup_size(256)
fn initLeafNodes(@builtin(global_invocation_id) globalId: vec3<u32>) {
    let idx = globalId.x;
    if (idx >= params.numParticles) {
        return;
    }
    
    let numInternal = params.numParticles - 1u;
    let nodeIdx = numInternal + idx; // Leaf nodes come after internal nodes
    
    // Get the particle index from sorted Morton codes
    let particleIdx = mortonCodes[idx].index;
    let particle = particles[particleIdx];
    
    bvhNodes[nodeIdx].centerOfMass = particle.position;
    bvhNodes[nodeIdx].totalMass = particle.mass;
    bvhNodes[nodeIdx].childLeft = i32(particleIdx); // Store original particle index
    bvhNodes[nodeIdx].childRight = -1;
    bvhNodes[nodeIdx].isLeaf = 1u;
    bvhNodes[nodeIdx].rangeLeft = idx;
    bvhNodes[nodeIdx].rangeRight = idx;
    
    // Root has no parent
    if (idx == 0u && params.numParticles == 1u) {
        bvhNodes[nodeIdx].parent = -1;
    }
}

// Compute bounding boxes / centers of mass bottom-up
@compute @workgroup_size(256)
fn computeBoundsBottomUp(@builtin(global_invocation_id) globalId: vec3<u32>) {
    let idx = globalId.x;
    if (idx >= params.numParticles) {
        return;
    }
    
    let numInternal = params.numParticles - 1u;
    let leafIdx = numInternal + idx;
    
    // Start from leaf and traverse up
    var nodeIdx = bvhNodes[leafIdx].parent;
    
    while (nodeIdx >= 0) {
        // Atomic increment visit count
        let prevCount = atomicAdd(&bvhNodes[u32(nodeIdx)].visitCount, 1u);
        
        // First visitor does nothing, second visitor computes the node
        if (prevCount == 0u) {
            // First thread to arrive, exit and let the second thread handle it
            return;
        }
        
        // Second thread: both children are done, compute this node
        let leftChild = bvhNodes[u32(nodeIdx)].childLeft;
        let rightChild = bvhNodes[u32(nodeIdx)].childRight;
        
        // Access fields directly from array (can't copy struct with atomic)
        let leftMass = bvhNodes[u32(leftChild)].totalMass;
        let rightMass = bvhNodes[u32(rightChild)].totalMass;
        let leftCOM = bvhNodes[u32(leftChild)].centerOfMass;
        let rightCOM = bvhNodes[u32(rightChild)].centerOfMass;
        
        let totalMass = leftMass + rightMass;
        
        var centerOfMass: vec3<f32>;
        if (totalMass > 0.0) {
            centerOfMass = (leftCOM * leftMass + rightCOM * rightMass) / totalMass;
        } else {
            centerOfMass = (leftCOM + rightCOM) * 0.5;
        }
        
        bvhNodes[u32(nodeIdx)].centerOfMass = centerOfMass;
        bvhNodes[u32(nodeIdx)].totalMass = totalMass;
        
        // Move up to parent
        nodeIdx = bvhNodes[u32(nodeIdx)].parent;
    }
}

// Reset visit counts for next frame
@compute @workgroup_size(256)
fn resetVisitCounts(@builtin(global_invocation_id) globalId: vec3<u32>) {
    let idx = globalId.x;
    let numNodes = params.numParticles * 2u - 1u;
    
    if (idx >= numNodes) {
        return;
    }
    
    atomicStore(&bvhNodes[idx].visitCount, 0u);
}
