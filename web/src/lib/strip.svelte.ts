// Кнопка страницы в полосе с горами: полосу рисует оболочка (HubTabs), а что делает кнопка — знает страница.
export const strip: { label: string; run: null | (() => void) } = $state({ label: '', run: null });
