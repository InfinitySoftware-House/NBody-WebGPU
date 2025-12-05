// Barnes-Hut Octree Implementation
// Builds a spatial tree for O(n log n) gravity computation

/**
 * Octree node for Barnes-Hut algorithm
 * Each node represents a cubic region of space
 */
class OctreeNode {
    constructor(centerX, centerY, centerZ, halfSize) {
        // Geometric properties
        this.centerX = centerX;
        this.centerY = centerY;
        this.centerZ = centerZ;
        this.halfSize = halfSize;

        // Physics properties (center of mass)
        this.comX = 0;
        this.comY = 0;
        this.comZ = 0;
        this.totalMass = 0;

        // Tree structure
        this.children = [null, null, null, null, null, null, null, null];
        this.particleIndex = -1; // Index of particle if this is a leaf with one particle
        this.particleCount = 0;  // Number of particles in this node
    }

    /**
     * Get octant index for a position (0-7)
     * Octants are numbered by binary: x + 2*y + 4*z (0 = negative, 1 = positive)
     */
    getOctant(x, y, z) {
        let octant = 0;
        if (x >= this.centerX) octant |= 1;
        if (y >= this.centerY) octant |= 2;
        if (z >= this.centerZ) octant |= 4;
        return octant;
    }

    /**
     * Get center of child octant
     */
    getChildCenter(octant) {
        const offset = this.halfSize * 0.5;
        return {
            x: this.centerX + ((octant & 1) ? offset : -offset),
            y: this.centerY + ((octant & 2) ? offset : -offset),
            z: this.centerZ + ((octant & 4) ? offset : -offset)
        };
    }

    /**
     * Check if position is within this node's bounds
     */
    contains(x, y, z) {
        return Math.abs(x - this.centerX) <= this.halfSize &&
            Math.abs(y - this.centerY) <= this.halfSize &&
            Math.abs(z - this.centerZ) <= this.halfSize;
    }
}

/**
 * Octree for Barnes-Hut N-body simulation
 */
export class Octree {
    constructor() {
        this.root = null;
        this.nodes = [];
        this.maxDepth = 30; // Prevent infinite recursion
    }

    /**
     * Build octree from particle data
     * @param {Float32Array} particles - Particle data (8 floats per particle: x,y,z,mass,vx,vy,vz,pad)
     * @param {number} numParticles - Number of particles
     */
    build(particles, numParticles) {
        if (numParticles === 0) return;

        // Find bounding box
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

        for (let i = 0; i < numParticles; i++) {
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

        // Create root node with some padding
        const sizeX = maxX - minX;
        const sizeY = maxY - minY;
        const sizeZ = maxZ - minZ;
        const maxSize = Math.max(sizeX, sizeY, sizeZ) * 1.01; // Small padding

        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;
        const centerZ = (minZ + maxZ) / 2;

        this.root = new OctreeNode(centerX, centerY, centerZ, maxSize / 2);
        this.nodes = [this.root];

        // Insert all particles
        for (let i = 0; i < numParticles; i++) {
            const offset = i * 8;
            const x = particles[offset];
            const y = particles[offset + 1];
            const z = particles[offset + 2];
            const mass = particles[offset + 3];

            this.insert(this.root, i, x, y, z, mass, 0);
        }

        // Calculate centers of mass
        this.calculateCenterOfMass(this.root);
    }

    /**
     * Insert a particle into the octree
     */
    insert(node, particleIndex, x, y, z, mass, depth) {
        if (depth > this.maxDepth) {
            // Max depth reached, just accumulate here
            node.totalMass += mass;
            node.particleCount++;
            return;
        }

        if (node.particleCount === 0) {
            // Empty node - insert directly
            node.particleIndex = particleIndex;
            node.particleCount = 1;
            node.comX = x;
            node.comY = y;
            node.comZ = z;
            node.totalMass = mass;
        } else if (node.particleIndex >= 0) {
            // Leaf with one particle - need to subdivide
            const oldIndex = node.particleIndex;
            const oldX = node.comX;
            const oldY = node.comY;
            const oldZ = node.comZ;
            const oldMass = node.totalMass;

            // Clear the node
            node.particleIndex = -1;
            node.particleCount = 0;
            node.totalMass = 0;

            // Re-insert the old particle
            this.insertIntoChild(node, oldIndex, oldX, oldY, oldZ, oldMass, depth);

            // Insert the new particle
            this.insertIntoChild(node, particleIndex, x, y, z, mass, depth);
        } else {
            // Internal node - insert into appropriate child
            this.insertIntoChild(node, particleIndex, x, y, z, mass, depth);
        }
    }

    /**
     * Insert particle into the appropriate child octant
     */
    insertIntoChild(node, particleIndex, x, y, z, mass, depth) {
        const octant = node.getOctant(x, y, z);

        if (node.children[octant] === null) {
            // Create child node
            const childCenter = node.getChildCenter(octant);
            const childNode = new OctreeNode(
                childCenter.x,
                childCenter.y,
                childCenter.z,
                node.halfSize / 2
            );
            node.children[octant] = childNode;
            this.nodes.push(childNode);
        }

        this.insert(node.children[octant], particleIndex, x, y, z, mass, depth + 1);
        node.particleCount++;
    }

    /**
     * Calculate center of mass for all nodes (post-order traversal)
     */
    calculateCenterOfMass(node) {
        if (node === null) return;

        // If leaf with single particle, COM is already set
        if (node.particleIndex >= 0) {
            return;
        }

        // Internal node - calculate from children
        let totalMass = 0;
        let comX = 0, comY = 0, comZ = 0;

        for (let i = 0; i < 8; i++) {
            const child = node.children[i];
            if (child !== null) {
                this.calculateCenterOfMass(child);

                comX += child.comX * child.totalMass;
                comY += child.comY * child.totalMass;
                comZ += child.comZ * child.totalMass;
                totalMass += child.totalMass;
            }
        }

        if (totalMass > 0) {
            node.comX = comX / totalMass;
            node.comY = comY / totalMass;
            node.comZ = comZ / totalMass;
            node.totalMass = totalMass;
        }
    }

    /**
     * Serialize octree to flat GPU-friendly format
     * Returns Float32Array with node data
     * 
     * Each node: 16 floats (64 bytes)
     * [0-2]: center of mass (x, y, z)
     * [3]: total mass
     * [4-6]: geometric center (x, y, z)
     * [7]: half size
     * [8-15]: child indices (-1 = no child)
     */
    serialize() {
        // First, assign indices to all nodes
        const nodeMap = new Map();
        for (let i = 0; i < this.nodes.length; i++) {
            nodeMap.set(this.nodes[i], i);
        }

        // Create output buffer
        const data = new Float32Array(this.nodes.length * 16);

        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i];
            const offset = i * 16;

            // Center of mass
            data[offset + 0] = node.comX;
            data[offset + 1] = node.comY;
            data[offset + 2] = node.comZ;
            data[offset + 3] = node.totalMass;

            // Geometric center
            data[offset + 4] = node.centerX;
            data[offset + 5] = node.centerY;
            data[offset + 6] = node.centerZ;
            data[offset + 7] = node.halfSize;

            // Child indices (as floats, will be reinterpreted as ints in shader)
            for (let j = 0; j < 8; j++) {
                const child = node.children[j];
                if (child === null) {
                    data[offset + 8 + j] = -1; // No child
                } else {
                    data[offset + 8 + j] = nodeMap.get(child);
                }
            }
        }

        return {
            data: data,
            nodeCount: this.nodes.length
        };
    }

    /**
     * Get statistics about the octree
     */
    getStats() {
        let leafCount = 0;
        let maxDepth = 0;

        const traverse = (node, depth) => {
            if (node === null) return;

            maxDepth = Math.max(maxDepth, depth);

            let isLeaf = true;
            for (let i = 0; i < 8; i++) {
                if (node.children[i] !== null) {
                    isLeaf = false;
                    traverse(node.children[i], depth + 1);
                }
            }

            if (isLeaf) leafCount++;
        };

        traverse(this.root, 0);

        return {
            totalNodes: this.nodes.length,
            leafNodes: leafCount,
            maxDepth: maxDepth
        };
    }
}
