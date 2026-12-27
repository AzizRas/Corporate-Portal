// Значки окна отправки и редактора фото: <Icon d={MI.flip} />. Отдельно от Icon.svelte, чтобы грузились только вместе с чатом.
export const MI: Record<string, string> = {
  flip: 'M12 3v18M9 6H4v12h5M15 6h1M19 6h1v1M20 11v2M20 17v1h-1M16 18h-1',
  rotate: 'M4 12a8 8 0 0 1 13.7-5.6L20 9M20 4v5h-5M12 11l4.500 4.500L12 20l-4.500-4.500z',
  brush: 'M20 4c-5 2-9 6-11 10l2 2c4-2 8-6 9-12zM9 14c-3 0-4 2-4 4 0 1-1 2-2 2 4 1 8 0 8-4',
  ratio: 'M4 4h16v16H4zM4 10h10v10M4 15h5v5',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  marker: 'M9 11l7-7 4 4-7 7H9zM9 11l-3 4 3 3 4-3M4 21h9',
  arrow: 'M5 19L19 5M10 5h9v9',
  eraser: 'M8 20l-5-5L14 4l6 6-10 10zM8.500 9.500l6 6M10 20h10',
  replace: 'M4 4h6v6H4zM14 14h6v6h-6zM14 5h4v5M16 8l2 2 2-2M10 19H6v-5M4 16l2-2 2 2',
  spoiler: 'M4 4h16v16H4zM8 8h.01M12 8h.01M16 8h.01M10 12h.01M14 12h.01M8 16h.01M12 16h.01M16 16h.01',
};
