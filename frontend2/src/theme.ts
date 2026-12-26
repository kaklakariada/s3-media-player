export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 's3-media-player:theme';

export function storedTheme(): Theme {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
}

export function applyTheme(theme: Theme): void {
    document.documentElement.dataset.theme = theme;
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
        ?.setAttribute('content', theme === 'dark' ? '#18181b' : '#f5f5f4');
    document.querySelector<HTMLLinkElement>('link[rel="icon"]')
        ?.setAttribute('href', theme === 'dark' ? '/favicon-dark.svg' : '/favicon.svg');
}

export function setTheme(theme: Theme): void {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    applyTheme(theme);
}
