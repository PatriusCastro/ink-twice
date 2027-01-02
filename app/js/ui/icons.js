// Original 24px line icons, drawn for this app.
const I = {
  back: 'M15 5l-7 7 7 7', undo: 'M8 6L4 10l4 4M4 10h10a5 5 0 010 10h-3', redo: 'M16 6l4 4-4 4M20 10H10a5 5 0 000 10h3',
  pages: 'M8 4h11v13H8zM5 8v12h10', more: 'M5 12h.01M12 12h.01M19 12h.01', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18',
  fountain: 'M12 21l-5-8 3-9h4l3 9zM12 21v-8M10.8 11.6a1.2 1.2 0 102.4 0 1.2 1.2 0 00-2.4 0', ball: 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3M4 21h7',
  marker: 'M8 13l7-9 5 4-7 9zM8 13l-1 4 2 1.500 4-1M4 21h9', eraser: 'M4 15l8-9 8 6-7 8H8zM8.500 10.500l7.500 6M13 20h7',
  lasso: 'M12 4c5 0 8 2.200 8 5.200S17 15 12 15s-8-2.600-8-5.800S7 4 12 4M8 14.500c-2 1-2 3.500 0 3.500s2 3-1 3', hand: 'M7 12V6.500a1.500 1.500 0 013 0V11V4.500a1.500 1.500 0 013 0V11V6a1.500 1.500 0 013 0v7V9.500a1.500 1.500 0 013 0V15c0 4-2.500 6-6 6s-5-1.500-8-7c-.8-1.600 1-2.500 2-2z',
  up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', trash: 'M5 7h14M10 4h4M7 7l1 13h8l1-13', prev: 'M14 6l-6 6 6 6', next: 'M10 6l6 6-6 6',
  check: 'M5 13l4.500 4.500L19 7',
  book: 'M6 4h12v16H6zM9 4v16M12.500 9h2.500', // a bound pad
  quick: 'M5 4h14v10l-6 6H5zM13 20v-6h6M8.500 8.500h7', // a loose sheet with a turned corner
  pdf: 'M6 3h8l4 4v6M14 3v4h4M6 3v18h4M17 14v7M14 18l3 3 3-3', // a page coming in
  pdfout: 'M6 3h8l4 4v4M14 3v4h4M6 3v18h4M17 21v-7M14 17l3-3 3 3', // a page going out
  backup: 'M4 9l2-4h12l2 4v10H4zM4 9h16M12 12v4.500M9.800 14.300L12 16.500l2.200-2.200', // a box, going in
  restore: 'M4 9l2-4h12l2 4v10H4zM4 9h16M12 17v-4.500M9.800 14.700L12 12.500l2.200 2.200', // the same box, coming out
  save: 'M12 4v11M7.500 10.500L12 15l4.500-4.500M4 17v3h16v-3', picture: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 4M15.500 8.800h.01',
  edit: 'M4 20l1-4L16 5l3 3L8 19zM13.500 7.500l3 3', clone: 'M9 9h11v11H9zM5 15H4V4h11v1M14.500 12v5M12 14.500h5', paste: 'M8 5H5v16h14V5h-3M9 3h6v4H9zM9 12h6M9 16h4',
  text: 'M5 7V5h14v2M12 5v14M9 19h6', tape: 'M3 10a7 7 0 1014 0 7 7 0 10-14 0M7.500 10a2.500 2.500 0 105 0 2.500 2.500 0 10-5 0M10 17h11l-1.500 2 1.500 2H7', // a roll with its end pulled out
  photo: 'M20 12V5H4v14h8M4 16l5-5 4 4M15 9h.01M18 15v6M15 18h6', ruler: 'M3 15L15 3l6 6L9 21zM7 11l2 2M10 8l3 3M13 5l2 2',
  laser: 'M4 19c5 1 4-7 9-8M13 9a3.500 3.500 0 107 0 3.500 3.500 0 10-7 0M16.500 9h.01', crop: 'M7 3v14h14M3 7h14v14', whole: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  pouch: 'M4 8h16v9a3 3 0 01-3 3H7a3 3 0 01-3-3zM4 8l2-4h12l2 4M8 12h5M15.500 12v3.500', // a zipped pencil pouch
  search: 'M4.500 10.500a6 6 0 1012 0 6 6 0 10-12 0M15 15l5 5', sort: 'M5 7h14M5 12h9M5 17h5', tag: 'M4 4h8l8 8-8 8-8-8zM8 8h.01',
  star: 'M12 3.500l2.600 5.400 5.900.800-4.300 4.100 1.100 5.900-5.300-2.900-5.300 2.900 1.100-5.900L3.500 9.700l5.900-.800z',
  mark: 'M7 3.500h10v17l-5-4.500-5 4.500z', // a ribbon
  outline: 'M4 6h16M8 12h12M8 18h12M4 12h.01M4 18h.01', link: 'M10 14l10-10M14 4h6v6M18 14v6H4V6h6', linkto: 'M10 8H7a4 4 0 000 8h3M14 8h3a4 4 0 010 8h-3M8.500 12h7',
  mic: 'M9 6a3 3 0 016 0v5a3 3 0 01-6 0zM5.500 11a6.500 6.500 0 0013 0M12 17.500V21M9 21h6', stop: 'M7 7h10v10H7z', pause: 'M9 6v12M15 6v12', play: 'M8 5.500v13l10.500-6.500z', speed: 'M4.500 17a8.500 8.500 0 1115 0M12 14l4-5',
  size: 'M8 8h11v12H8zM8 4h11M8 2.500v3M19 2.500v3M4 8v12M2.500 8h3M2.500 20h3',
  update: 'M19 9.500A7.500 7.500 0 005.500 8M5 4v4.500h4.500M5 14.500A7.500 7.500 0 0018.500 16M19 20v-4.500h-4.500', // round and back as new
  again: 'M5 12a7 7 0 107-7H8M10.500 2.500L8 5l2.500 2.500',
  notes: 'M5 3h14v18H5zM8.500 8h7M8.500 12h7M8.500 16h4', memory: 'M5 3h14v18H5zM8 9.500c2.500 2.600 5.500 2.600 8 0M9 11l-1 1.800M12 11.500v2.100M15 11l1 1.800', // a sheet with its eye shut
  compare: 'M4 3h11v14H4zM9 7h11v14H9z',
  cloud: 'M7 18.500a4 4 0 01-.6-7.950 5.800 5.800 0 0111.200 1A3.600 3.600 0 0117 18.500z', cloudok: 'M7 18.500a4 4 0 01-.6-7.950 5.800 5.800 0 0111.200 1A3.600 3.600 0 0117 18.500zM9.300 14l2 2 3.600-3.800',
  cloudoff: 'M9.500 6.500a5.800 5.800 0 018.100 5.050A3.600 3.600 0 0119.800 17M16 18.500H7a4 4 0 01-.6-7.950A5.800 5.800 0 017 9M4 4l16 16', alert: 'M12 4l9 15.500H3zM12 10v4.500M12 17h.01',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6', key: 'M4.500 15.500a4 4 0 108 0 4 4 0 10-8 0M11.300 12.700L19 5M15.500 8.500l3 3M18 6l2 2', tablet: 'M6 3h12v18H6zM11 18h2', out: 'M13 4H5v16h8M10 12h10M16.500 8.500L20 12l-3.500 3.500',
  shape: 'M4 4h9v9H4zM16 9.300a5.900 5.900 0 11-6.700 6.700',
  palette: 'M12 3a9 9 0 100 18c2 0 2.300-1.500 1.600-2.700-.8-1.400 0-2.800 1.600-2.800H18a3 3 0 003-3c0-5.300-4-9.500-9-9.500zM7.500 12h.01M10 7.800h.01M15 7.800h.01',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 017 0v3M12 14.500v2', unlock: 'M6 11h12v9H6zM8.500 11V7a3.500 3.500 0 016.800-1.200M12 14.500v2',
  move: 'M12 3v18M3 12h18M9.500 5.500L12 3l2.500 2.500M9.500 18.500L12 21l2.500-2.500M5.500 9.500L3 12l2.500 2.500M18.500 9.500L21 12l-2.500 2.500',
  install: 'M12 3v10M8.500 9.500L12 13l3.500-3.500M8 6H5v11h14V6h-3M9 20.500h6', // onto the device
};
export const icon = (n, size = 24) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${n === 'more' ? 3 : 1.7}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${I[n]}"/></svg>`;
/** An icon beside its words. text must be our own wording: it goes in as HTML. */
export const label = (n, text) => `${icon(n, 20)}<span>${text}</span>`;
