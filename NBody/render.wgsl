// N-Body Render Shaders - SIMPLIFIED for debugging
// Renders particles as billboarded quads

struct Uniforms {
    viewProjection: mat4x4<f32>,
    cameraRight: vec3<f32>,
    _pad1: f32,
    cameraUp: vec3<f32>,
    _pad2: f32,
    cameraPosition: vec3<f32>,
    _pad3: f32,
}

struct Particle {
    position: vec3<f32>,
    mass: f32,
    velocity: vec3<f32>,
    _pad: f32,
}

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec3<f32>,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;

// Quad vertices for billboarding (two triangles)
const QUAD_POSITIONS = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(1.0, -1.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, 1.0)
);

@vertex
fn vertexMain(
    @builtin(vertex_index) vertexIndex: u32,
    @builtin(instance_index) instanceIndex: u32
) -> VertexOutput {
    let particle = particles[instanceIndex];
    let quadVertex = QUAD_POSITIONS[vertexIndex % 6u];
    
    // Particle size - Scale for SI units (1e30 kg mass, 1e11 m distance)
    // Normalize mass to roughly Solar Mass (1.989e30)
    let visualScale = particle.mass / 1.989e30; 
    // Base size ~1.5 million km (fits well at AU distance), scale up for massive stars
    let size = (2.0 + visualScale * 8.0) * 1.0e9; 
    
    // Billboard the quad to face the camera
    let offset = uniforms.cameraRight * quadVertex.x * size 
               + uniforms.cameraUp * quadVertex.y * size;
    let worldPosition = particle.position + offset;
    
    // Color based on velocity - scale of 30 km/s (30000 m/s)
    let speed = length(particle.velocity) / 29780.0; // Earth orbital speed normalized
    var color: vec3<f32>;
    if (speed < 0.5) {
        color = mix(vec3<f32>(0.3, 0.4, 1.0), vec3<f32>(0.6, 0.8, 1.0), speed * 2.0);
    } else if (speed < 1.0) {
        let t = (speed - 0.5) * 2.0;
        color = mix(vec3<f32>(0.6, 0.8, 1.0), vec3<f32>(1.0, 0.9, 0.5), t);
    } else {
        let t = min((speed - 1.0) * 0.5, 1.0);
        color = mix(vec3<f32>(1.0, 0.9, 0.5), vec3<f32>(1.0, 0.4, 0.2), t);
    }
    
    var output: VertexOutput;
    output.position = uniforms.viewProjection * vec4<f32>(worldPosition, 1.0);
    output.uv = quadVertex * 0.5 + 0.5;
    output.color = color;
    
    return output;
}

@fragment
fn fragmentMain(input: VertexOutput) -> @location(0) vec4<f32> {
    // Distance from center (uv is 0..1, center is 0.5)
    let center = vec2<f32>(0.5, 0.5);
    let d = distance(input.uv, center) * 2.0; // 0 at center, 1 at edge
    
    // Discard outside circle
    if (d > 1.0) {
        discard;
    }
    
    // Realistic star shading
    // Extremely bright, sharp core
    let core = exp(-d * d * 16.0); 
    
    // Soft outer glow / corona
    let halo = exp(-d * 2.0);
    
    let intensity = core * 2.0 + halo * 0.1;
    
    // Alpha falls off with intensity but we keep it opaque enough in center
    let alpha = saturate(intensity);
    
    // Mix color with white for the hot core
    let finalColor = mix(input.color, vec3<f32>(1.0, 1.0, 1.0), core * 0.8);
    
    return vec4<f32>(finalColor * intensity, alpha);
}
