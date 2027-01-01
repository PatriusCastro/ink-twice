// Original 24px line icons, drawn for this app.
const I = {
  back: 'M15 5l-7 7 7 7', undo: 'M8 6L4 10l4 4M4 10h10a5 5 0 010 10h-3', redo: 'M16 6l4 4-4 4M20 10H10a5 5 0 000 10h3',
  pages: 'M8 4h11v13H8zM5 8v12h10', more: 'M5 12h.01M12 12h.01M19 12h.01', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18',
  fountain: 'M12 21l-5-8 3-9h4l3 9zM12 21v-8M10.8 11.6a1.2 1.2 0 102.4 0 1.2 1.2 0 00-2.4 0', ball: 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3M4 21h7',
  marker: 'M8 13l7-9 5 4-7 9zM8 13l-1 4 2 1.500 4-1M4 21h9', eraser: 'M4 15l8-9 8 6-7 8H8zM8.500 10.500l7.500 6M13 20h7',
  lasso: 'M12 4c5 0 8 2.200 8 5.200S17 15 12 15s-8-2.600-8-5.800S7 4 12 4M8 14.500c-2 1-2 3.500 0 3.500s2 3-1 3', hand: 'M7 12V6.500a1.500 1.500 0 013 0V11V4.500a1.500 1.500 0 013 0V11V6a1.500 1.500 0 013 0v7V9.500a1.500 1.500 0 013 0V15c0 4-2.500 6-6 6s-5-1.500-8-7c-.8-1.600 1-2.500 2-2z',
  up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', trash: 'M5 7h14M10 4h4M7 7l1 13h8l1-13', prev: 'M14 6l-6 6 6 6', next: 'M10 6l6 6-6 6',
};
export const icon = (n) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="${n === 'more' ? 3 : 1.7}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${I[n]}"/></svg>`;
