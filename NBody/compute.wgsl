// N-Body Compute Shader
// Calculates gravitational forces between all particle pairs

struct Params {
    deltaTime: f32,
    gravity: f32,
    softening: f32,
    damping: f32,
    numParticles: u32,
    _pad1: u32,
    _pad2: u32,
    _pad3: u32,
}

struct Particle {
    position: vec3<f32>,
    mass: f32,
    velocity: vec3<f32>,
    _pad: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> particlesIn: array<Particle>;
@group(0) @binding(2) var<storage, read_write> particlesOut: array<Particle>;

const WORKGROUP_SIZE: u32 = 256u;

var<workgroup> sharedParticles: array<Particle, WORKGROUP_SIZE>;

@compute @workgroup_size(256)
fn main(
    @builtin(global_invocation_id) globalId: vec3<u32>,
    @builtin(local_invocation_id) localId: vec3<u32>,
    @builtin(workgroup_id) groupId: vec3<u32>
) {
    let idx = globalId.x;
    let isValidThread = idx < params.numParticles;
    
    // Load particle data (use dummy for out-of-bounds threads)
    var particle: Particle;
    if (isValidThread) {
        particle = particlesIn[idx];
    } else {
        particle.position = vec3<f32>(0.0, 0.0, 0.0);
        particle.mass = 0.0;
        particle.velocity = vec3<f32>(0.0, 0.0, 0.0);
        particle._pad = 0.0;
    }
    
    var acceleration = vec3<f32>(0.0, 0.0, 0.0);
    let softeningSq = params.softening * params.softening;
    
    // Simple direct approach without tiling (avoids barrier issues)
    for (var j = 0u; j < params.numParticles; j++) {
        // Skip self-interaction
        if (j == idx) {
            continue;
        }
        
        let other = particlesIn[j];
        let r = other.position - particle.position;
        let distSq = dot(r, r) + softeningSq;
        let dist = sqrt(distSq);
        let invDist3 = 1.0 / (distSq * dist);
        
        // F = G * m1 * m2 / r^2, a = F / m1 = G * m2 / r^2
        acceleration += r * (params.gravity * other.mass * invDist3);
    }
    
    // Only write output for valid threads
    if (isValidThread) {
        // Leapfrog integration (more stable than Euler)
        var newVelocity = particle.velocity + acceleration * params.deltaTime;
        newVelocity *= params.damping;
        
        let newPosition = particle.position + newVelocity * params.deltaTime;
        
        // Write output
        particlesOut[idx].position = newPosition;
        particlesOut[idx].mass = particle.mass;
        particlesOut[idx].velocity = newVelocity;
        particlesOut[idx]._pad = 0.0;
    }
}
