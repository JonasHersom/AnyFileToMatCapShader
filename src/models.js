// The built-in models. `builtin: 'sphere'` is made in code, the others are OBJ files in
// public/models/ (urls are relative to index.html with no leading slash and without "public/":
// Vite serves public/ at the site root and copies it to the root of dist/, so the site also
// works from a sub-folder of the server).

export const MODELS = [
  { id: 'sphere', name: 'Sphere (built-in)', builtin: 'sphere' },
  { id: 'beaver', name: 'Beaver', url: 'models/beaver.obj' },
  { id: 'platypus', name: 'Platypus', url: 'models/platypus.obj' },
  { id: 'teapot', name: 'Teapot', url: 'models/teapot.obj' },
  { id: 'dragon', name: 'Dragon', url: 'models/dragon.obj' },
  { id: 'armadillo', name: 'Armadillo', url: 'models/armadillo.obj' },
  { id: 'bunny', name: 'Bunny', url: 'models/bunny.obj' },
];
