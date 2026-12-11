// Draws a MatCap: a picture of a lit sphere seen from the front, with the source image wrapped
// around the sphere. One full-screen draw into a square texture, no vertex buffers.
//
// Steps per pixel of the MatCap:
//   1. sphere normal n (view space, +z towards the viewer; outside the disc the rim normal)
//   2. turn n into the picture's own frame (the sphere can be turned: yaw / pitch / roll)
//   3. longitude / latitude -> uv on the picture, repeated tilesX x tilesY times around the sphere
//   4. pixelate, blur (mip level), sharpen -> colour of the picture. The mip level is chosen from
//      how many texels of the picture one pixel of the MatCap covers (so a 2048 px page does not
//      sparkle, and the poles, where the picture is squeezed to a point, get smooth), plus the
//      user's blur on top
//   5. colour adjust (hue, saturation, contrast, brightness)
//   6. Phong lighting with n (the light stays fixed to the viewer, only the picture turns)

struct Params {
    light: vec4f,         // xyz: direction towards the light, view space
    rot0: vec4f,          // rows of the view -> picture rotation (xyz)
    rot1: vec4f,
    rot2: vec4f,
    kd: f32,
    ks: f32,
    shininess: f32,
    La: f32,
    Le: f32,
    lod: f32,             // mip level the image is read from (this is the blur)
    sharpen: f32,         // unsharp mask amount
    pixelCells: f32,      // pixels across one repeat of the picture, 0 = off
    brightness: f32,
    contrast: f32,
    saturation: f32,
    hue: f32,             // radians
    tilesX: f32,
    tilesY: f32,
    aspect: f32,          // source height / width
    pixelSize: f32,       // size of one pixel of the MatCap in xy units (2 / texture size)
};                        // 128 bytes

@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;   // linear, mipmapFilter linear, REPEAT in u, clamp-to-edge in v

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
const TAU: f32 = 6.28318531;

// One read of the picture at mip level `lod`. From lod 1 up it is a 3x3 tent filter one texel
// (of that level) wide, which hides the diamond pattern a plain bilinear read of a tiny mip
// level shows. At lod 0 the radius is 0, so an unblurred picture is not touched.
fn tap(uv: vec2f, lod: f32) -> vec4f {
    let level = min(i32(floor(lod)), i32(textureNumLevels(src)) - 1);
    let texel = 1.0 / vec2f(textureDimensions(src, level));
    let radius = texel * clamp(lod, 0.0, 1.0);
    var sum = vec4f(0.0);
    for (var j = -1; j <= 1; j++) {
        for (var i = -1; i <= 1; i++) {
            let w = f32((2 - abs(i)) * (2 - abs(j)));
            sum += textureSampleLevel(src, samp, uv + vec2f(f32(i), f32(j)) * radius, lod) * w;
        }
    }
    return sum / 16.0;
}

// Turns a colour around the grey axis (1, 1, 1): Rodrigues' rotation formula.
fn hueRotate(c: vec3f, angle: f32) -> vec3f {
    let k = vec3f(0.57735027);
    let ca = cos(angle);
    let sa = sin(angle);
    return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}

// The sphere normal (view space, +z towards the viewer) at a point of the disc. Outside the disc
// the rim normal is used, so the picture is extended radially and linear filtering at the
// silhouette never blends in a background colour.
fn sphereNormal(point: vec2f) -> vec3f {
    var xy = point;
    let r2 = dot(xy, xy);
    if (r2 > 1.0) { xy = xy / sqrt(r2); }
    return vec3f(xy, sqrt(max(0.0, 1.0 - dot(xy, xy))));
}

// Where on the picture is the surface point with normal n? The sphere may be turned, so n is
// first moved into the picture's own frame. The whole picture goes once around the sphere
// (360 degrees) and from pole to pole; tilesX / tilesY repeat it. Scaled around the centre, so
// the middle of a repeat faces the viewer. With tilesX = 2 the whole picture covers the front
// half of the sphere. Whole numbers of repeats make the seam at the back match (the sampler
// repeats u).
fn pictureUV(n: vec3f) -> vec2f {
    let pn = vec3f(dot(p.rot0.xyz, n), dot(p.rot1.xyz, n), dot(p.rot2.xyz, n));
    // atan2(0, 0) is not defined, which happens at the poles of the picture sphere
    var lon = 0.0;
    if (abs(pn.x) + abs(pn.z) > 0.000001) { lon = atan2(pn.x, pn.z); }
    let lat = asin(clamp(pn.y, -1.0, 1.0));
    let u = lon / TAU + 0.5;                                  // 0..1 once around, 0.5 = facing the viewer
    let v = 0.5 - lat / PI;                                   // v = 0 is the top row
    return vec2f((u - 0.5) * p.tilesX + 0.5, (v - 0.5) * p.tilesY + 0.5);
}

// the difference of two u values, taking the jump at the seam (a whole number of repeats) away
fn seamless(d: f32, period: f32) -> f32 {
    return d - period * round(d / period);
}

@fragment
fn main_fs(input: VertexOutput) -> @location(0) vec4f {
    let n = sphereNormal(input.xy);
    var uv = pictureUV(n);

    // Footprint: how many texels of the picture one pixel of the MatCap covers, from the uv of
    // the two neighbouring pixels. It is large near the poles of the picture sphere.
    let uvRight = pictureUV(sphereNormal(input.xy + vec2f(p.pixelSize, 0.0)));
    let uvUp = pictureUV(sphereNormal(input.xy + vec2f(0.0, p.pixelSize)));
    let texels = vec2f(textureDimensions(src, 0));
    let stepX = vec2f(seamless(uvRight.x - uv.x, p.tilesX), uvRight.y - uv.y) * texels;
    let stepY = vec2f(seamless(uvUp.x - uv.x, p.tilesX), uvUp.y - uv.y) * texels;
    let lod = log2(max(max(length(stepX), length(stepY)), 1.0)) + p.lod;

    // Pixelate: square pixels of the source (that is what aspect is for)
    if (p.pixelCells > 0.0) {
        let cells = vec2f(max(round(p.pixelCells), 1.0), max(round(p.pixelCells * p.aspect), 1.0));
        uv = (floor(uv * cells) + 0.5) / cells;
    }
    // v is clamped by the sampler, which is right for one repeat. More repeats need fract().
    if (p.tilesY > 1.0) { uv.y = fract(uv.y); }

    // Smooth / sharpen: a higher mip level is a free blur, and the unsharp mask is the picture
    // minus a blurrier version of itself.
    var s = tap(uv, lod);
    if (p.sharpen > 0.0) {
        s = s + p.sharpen * (s - tap(uv, lod + 2.0));
    }
    var albedo = mix(vec3f(1.0), s.rgb, clamp(s.a, 0.0, 1.0));   // transparent pixels become white, not black
    albedo = clamp(albedo, vec3f(0.0), vec3f(1.0));

    // Colour adjust
    albedo = hueRotate(albedo, p.hue);
    let grey = dot(albedo, vec3f(0.2126, 0.7152, 0.0722));
    albedo = mix(vec3f(grey), albedo, p.saturation);
    albedo = (albedo - 0.5) * p.contrast + 0.5 + p.brightness;
    albedo = clamp(albedo, vec3f(0.0), vec3f(1.0));

    // Light: Phong, the eye is at +z in view space
    let l = normalize(p.light.xyz);
    let h = normalize(l + vec3f(0.0, 0.0, 1.0));
    let diffuse = max(dot(n, l), 0.0);
    let specular = select(0.0, pow(max(dot(n, h), 0.0), p.shininess), dot(n, l) > 0.0);
    let color = (albedo * (p.La + p.kd * diffuse) + vec3f(p.ks * specular)) * p.Le;
    return vec4f(clamp(color, vec3f(0.0), vec3f(1.0)), 1.0);
}
