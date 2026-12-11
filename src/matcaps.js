// The built-in MatCaps: PNG files in public/matcaps/ (made by tools/generate_matcaps.py).
// Urls are relative to index.html with no leading slash (Vite serves public/ at the site root
// and copies it to the root of dist/), so the site also works from a sub-folder of the server.

export const MATCAPS = [
  { id: 'clay', name: 'Clay', url: 'matcaps/clay.png' },
  { id: 'chrome', name: 'Chrome', url: 'matcaps/chrome.png' },
  { id: 'glossy-red', name: 'Glossy red', url: 'matcaps/glossy-red.png' },
  { id: 'jade', name: 'Jade', url: 'matcaps/jade.png' },
  { id: 'pearl', name: 'Pearl', url: 'matcaps/pearl.png' },
  { id: 'toon', name: 'Toon', url: 'matcaps/toon.png' },
  { id: 'normals', name: 'Normals (debug)', url: 'matcaps/normals.png' },
  { id: 'custom1', name: 'Custom 1', url: 'matcaps/custom-matcap1.png' },
  { id: 'custom2', name: 'Custom 2', url: 'matcaps/custom-matcap2.png' },
  { id: 'custom3', name: 'Custom 3', url: 'matcaps/custom-matcap3.png' },
  { id: 'custom4', name: 'Custom 4', url: 'matcaps/custom-matcap4.png' },
  { id: 'custom5', name: 'Custom 5', url: 'matcaps/custom-matcap5.png' },
];
