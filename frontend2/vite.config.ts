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
        coverage: {
            provider: 'v8',
            reporter: ['lcov', 'text'],
            reportsDirectory: 'coverage',
            include: ['src/**/*.ts'],
            exclude: ['src/**/*.test.ts', 'src/main.ts', 'src/vite-env.d.ts'],
        },
    },
});
