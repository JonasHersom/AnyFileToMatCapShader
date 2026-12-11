// Shows a MatCap texture as a round picture in a small canvas (the panel's preview): the lit
// sphere itself, not the flat image it was made from. Premultiplied alpha, so the corners of
// the square texture are see-through.

@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) xy: vec2f,   // -1..1, y points up
};

@vertex
fn main_vs(@builtin(vertex_index) i: u32) -> VertexOutput {
    var c = array<vec2f, 4>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0));
    var output: VertexOutput;
    output.position = vec4f(c[i], 0.0, 1.0);
    output.xy = c[i];
    return output;
}

@fragment
fn main_fs(input: VertexOutput) -> @location(0) vec4f {
    // the same lookup as matcap.wgsl: y up on the screen is the top row of the texture
    let uv = vec2f(input.xy.x, -input.xy.y) * 0.5 + 0.5;
    let color = textureSampleLevel(tex, samp, uv, 0.0).rgb;
    let inside = 1.0 - smoothstep(0.985, 1.0, length(input.xy));   // soft edge
    return vec4f(color * inside, inside);
}
