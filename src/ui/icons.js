const paths = {
  edit: 'M4 16l12-12 4 4-12 12H4zM13 7l4 4',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3',
  arm: 'M3 21h13M5 21v-3h9v3M8 18l-3-8m6 8L9 10M4 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M9 5l8-2 2 4-10 2M18 7l1 4m-3 3 1-3h4l1 3',
  target:
    'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 2v5m0 10v5M2 12h5m10 0h5M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  settings:
    'M9.5 4 10 2h4l.5 2 3 1.7 2-.5 2 3.5-1.5 1.6v3.4l1.5 1.6-2 3.5-2-.5-3 1.7-.5 2h-4l-.5-2-3-1.7-2 .5-2-3.5L4 13.7v-3.4L2.5 8.7l2-3.5 2 .5zM8.6 12a3.4 3.4 0 1 0 6.8 0 3.4 3.4 0 1 0-6.8 0',
  box: 'M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  table: 'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11',
  upload: 'M4 15v5h16v-5M12 16V3M7 8l5-5 5 5',
  download: 'M4 16v4h16v-4M12 3v12M7 10l5 5 5-5',
  sliders:
    'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9M6 4h4v4H6zM14 10h4v4h-4zM8 16h4v4H8z',
  reset: 'M4 4v6h6M4 10a8.5 8.5 0 1 1 .8 6',
  grid: 'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
  fit: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 9h8v6H8z',
  route:
    'M3 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M16 18a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M8 6h9a3 3 0 1 1 0 6H7a3 3 0 1 0 0 6h9',
  undo: 'M8 5l-5 5 5 5M3 10h11a6 6 0 0 1 6 6v2',
  redo: 'M16 5l5 5-5 5m5-5H10a6 6 0 0 0-6 6v2',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  plus: 'M5 12h14m-7-7v14',
  minus: 'M5 12h14',
  play: 'M6 4v16l13-8z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  palette:
    'M12 2a10 10 0 1 0 0 20c4 0-2-6 3-6h3c7 0 4-14-6-14ZM7 10h.5M11 6.5h.5M16 8h.5M7.5 15H8',
  layers: 'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
  monitor: 'M3 4h18v13H3zM12 17v4m-5 0h10',
  chip: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3',
  chart: 'M3 3v18h18M5 15l5-7 4 5 6-9',
  tray: 'M3 13v7h18v-7M12 3v12m-5-5 5 5 5-5',
  prev: 'M5 5v14M19 5 9 12l10 7Z',
  next: 'M19 5v14M5 5l10 7-10 7Z',
  power: 'M12 2v10M6 5a9 9 0 1 0 12 0',
  exit: 'M11 3H4v18h7m-2-9h12m-5-5 5 5-5 5',
  external: 'M10 5H4v15h15v-6M14 3h7v7m0-7L10 14',
  refresh:
    'M4 4v6h6M4 10a8.5 8.5 0 0 1 16-2M20 20v-6h-6m6 0a8.5 8.5 0 0 1-16 2',
  terminal: 'M3 5h18v14H3zM7 9l3 3-3 3m6 0h4',
  expand: 'M6 9l6 6 6-6',
  sun: 'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  moon: 'M20.5 14.5A9 9 0 0 1 9.5 3.5a9 9 0 1 0 11 11Z',
  check: 'M5 12l5 5L20 7',
}
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('icon')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}
export function addIcons() {
  for (const node of document.querySelectorAll('[data-icon]'))
    node.prepend(icon(node.dataset.icon))
}
