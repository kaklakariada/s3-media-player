import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    // Relative asset URLs, so the app also works when served from a subfolder
    base: './',
    define: {
        global: 'globalThis',
    },
    build: {
        outDir: 'build',
    },
    test: {
        // Tests run in real browsers, see README.md
        browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            instances: [
                {
                    browser: 'chromium',
                    // Tests start playback without a user gesture
                    provider: playwright({ launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } }),
                },
                {
                    browser: 'firefox',
                    provider: playwright({ launchOptions: { firefoxUserPrefs: { 'media.autoplay.default': 0 } } }),
                },
            ],
        },
        coverage: {
            provider: 'v8',
            reporter: ['lcov', 'text'],
            reportsDirectory: 'coverage',
            include: ['src/**/*.ts'],
            exclude: ['src/**/*.test.ts', 'src/test/**', 'src/main.ts', 'src/vite-env.d.ts'],
        },
    },
});
