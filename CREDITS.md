# Credits

## Code

- **File conversion:** [p2r3/convert](https://github.com/p2r3/convert) ("Convert to it!"), GPL-2.0-or-later, © PortalRunner and contributors. Included unmodified in `src/convert/`.
- **Cross-origin isolation on static hosting** (`public/coi-serviceworker.js`): the approach of [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) (Guido Zuidhof) and [mini-coi](https://github.com/WebReflection/mini-coi) (Andrea Giammarchi), MIT, the same one convert ships in its own `mini-coi.js`.
- **Course helpers** (`public/lib/`): MV.js, genmipmap.js, OBJParser.js, from the DTU course 02561 Computer Graphics.

## Models (`public/models/*.obj`)

- beaver.obj: SallyWinter's w05p2 solution
- platypus.obj: JonasHersom's w05p2 solution
- teapot.obj,mtl: Newell teapot, sourced from 02561 content w08.
- armadillo.obj: Stanford Armadillo, sourced from ([Stanford 3D Scanning Repository](https://graphics.stanford.edu/data/3Dscanrep/)). Converted from .ply to .obj with p2r3/convert 
- bunny.obj: Stanford Bunny, sourced from ([Stanford 3D Scanning Repository](https://graphics.stanford.edu/data/3Dscanrep/)). Converted from .ply to .obj with p2r3/convert
- dragon.obj: Stanford Dragon, sourced from ([Stanford 3D Scanning Repository](https://graphics.stanford.edu/data/3Dscanrep/)). Converted from .ply to .obj with p2r3/convert

## MatCaps (`public/matcaps/*.png`)

- chrome, clay, glossy-red, jade, normals, pearl, toon: Generated with - `tools/generate_matcaps.py` which was built with claude.ai
- custom-matcap1..* Created with this tool.