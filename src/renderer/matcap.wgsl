// MatCap shader: the colour of a pixel depends only on the direction the surface faces
// *as seen from the camera*. The MatCap is a picture of a lit sphere seen from the front, so
// a normal pointing at the viewer reads the centre of the picture, a normal pointing right
// reads the right edge, and so on. No lights, no view vector, no uv coordinates, and it is not
// an environment map (no reflection vector).

struct Uniforms {
    mvp: mat4x4f,         // projection * view * model
    modelView: mat4x4f,   // view * model
    normalMat: mat4x4f,   // inverse transpose of modelView
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var matcap: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) nView: vec3f,   // normal in VIEW space (not world space, the MatCap is glued to the camera)
    @location(1) pView: vec3f,   // position in view space, the eye is at the origin
};

@vertex
fn main_vs(@location(0) pos: vec4f, @location(1) normal: vec4f) -> VertexOutput {
    var output: VertexOutput;
    output.position = u.mvp * pos;
    output.nView = (u.normalMat * vec4f(normal.xyz, 0.0)).xyz;
    output.pView = (u.modelView * pos).xyz;
    return output;
}

@fragment
fn main_fs(input: VertexOutput) -> @location(0) vec4f {
    var n = normalize(input.nView);   // interpolation shortens normals, so normalise again
    // Uploaded models can have the wrong winding, which flips their normals. A normal that
    // points away from the eye (the eye is at the origin, so pView points from the eye to the
    // surface) is turned around, so every model is shaded from the outside.
    if (dot(n, input.pView) > 0.0) { n = -n; }

    // x: -1..1 -> u 0..1. WebGPU texture coordinate v = 0 is the TOP row and the normal's y
    // points up, so y is flipped.
    let uv = vec2f(n.x, -n.y) * 0.5 + 0.5;
    return vec4f(textureSample(matcap, samp, uv).rgb, 1.0);
}
