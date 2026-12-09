// Draws a MatCap: a picture of a lit sphere seen from the front, with the source image wrapped
// around the sphere. One full-screen draw into a square texture, no vertex buffers.
// See architecture.md §5.2 for the four layers (wrap, smooth, light, edge).

struct Params {
    light: vec4f,         // xyz: direction towards the light, view space
    kd: f32,
    ks: f32,
    shininess: f32,
    La: f32,
    Le: f32,
    lod: f32,             // mip level the image is read from (this is the blur)
    pad0: f32,
    pad1: f32,
};                        // 48 bytes

@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;   // linear, mipmapFilter linear, clamp-to-edge

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) xy: vec2f,                // -1..1, y points up
};

@vertex
fn main_vs(@builtin(vertex_index) i: u32) -> VertexOutput {
    // triangle strip, like genmipmap.js
    var c = array<vec2f, 4>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0));
    var output: VertexOutput;
    output.position = vec4f(c[i], 0.0, 1.0);
    output.xy = c[i];
    return output;
}

const PI: f32 = 3.14159265;

@fragment
fn main_fs(input: VertexOutput) -> @location(0) vec4f {
    // Edge: outside the disc the rim normal is used, so the picture is extended radially and
    // linear filtering at the silhouette never blends in a background colour.
    var xy = input.xy;
    let r2 = dot(xy, xy);
    if (r2 > 1.0) { xy = xy / sqrt(r2); }
    let n = vec3f(xy, sqrt(max(0.0, 1.0 - dot(xy, xy))));   // sphere normal, +z towards the viewer

    // Wrap: the front half of the sphere gets the WHOLE image (longitude -90..90 degrees -> u,
    // latitude -90..90 degrees -> v). Only the front hemisphere is visible, so there is no seam.
    // atan2(0, 0) is not defined, which would happen on the rim at the poles, hence the max().
    let lon = atan2(n.x, max(n.z, 0.0001));
    let lat = asin(clamp(n.y, -1.0, 1.0));
    let uv = vec2f(lon / PI + 0.5, 0.5 - lat / PI);          // v = 0 is the top row

    // Smooth: a higher mip level is a free blur
    let s = textureSampleLevel(src, samp, uv, p.lod);
    let albedo = mix(vec3f(1.0), s.rgb, s.a);                // transparent pixels become white, not black

    // Light: Phong, the eye is at +z in view space
    let l = normalize(p.light.xyz);
    let h = normalize(l + vec3f(0.0, 0.0, 1.0));
    let diffuse = max(dot(n, l), 0.0);
    let specular = select(0.0, pow(max(dot(n, h), 0.0), p.shininess), dot(n, l) > 0.0);
    let color = (albedo * (p.La + p.kd * diffuse) + vec3f(p.ks * specular)) * p.Le;
    return vec4f(clamp(color, vec3f(0.0), vec3f(1.0)), 1.0);
}
