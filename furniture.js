// Your furniture. Sizes are in centimetres, seen from above:
//   w = width (side to side), d = depth (front to back).
// Optional: qty (how many you own, default 1), color, shape ('rect' or 'ellipse').
// Entries here are loaded every time the planner opens; the file wins over
// edits made in the app for the same id. To remove one for good, delete it here.
window.MY_FURNITURE = [
  { id: 'bed-180', name: 'Säng 180', w: 180, d: 200, color: '#8fa3b8' },
  { id: 'bed-120', name: 'Säng 120', w: 120, d: 200, color: '#9bb89f' },
  { id: 'bed-90', name: 'Säng 90', w: 90, d: 200, qty: 2, color: '#d9a7a0' },
  { id: 'sofa', name: 'Soffa', w: 252, d: 95, color: '#c9b79c' },
  { id: 'peters-skrivbord', name: 'Peters skrivbord', w: 120, d: 80, color: '#e3cf8d' },
  { id: 'maltes-skrivbord', name: 'Maltes skrivbord', w: 160, d: 80, color: '#e3cf8d' },
  { id: 'bokhylla', name: 'Bokhylla', w: 80, d: 30, qty: 3, color: '#7d6b5d' },
  { id: 'bank', name: 'Bänk', w: 120, d: 42, qty: 3, color: '#a8a8a8' },
  { id: 'tyras-sminkbord', name: 'Tyras sminkbord', w: 120, d: 41, color: '#b3a2c7' },
  { id: 'garderob', name: 'Garderob', w: 80, d: 55, qty: 2, color: '#a8a8a8' },
  // { id: 'sofa', name: 'Sofa', w: 220, d: 95, color: '#8fa3b8' },
  // { id: 'dining-chair', name: 'Chair', w: 45, d: 50, qty: 6 },
  // { id: 'round-table', name: 'Round table', w: 110, d: 110, shape: 'ellipse' },
];
