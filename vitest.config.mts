import { defineConfig } from 'vitest/config';

export default defineConfig({
	resolve: { alias: { obsidian: 'obsidian-test-mocks/obsidian' } },
	test: {
		environment: 'jsdom',
		setupFiles: ['obsidian-test-mocks/vitest-setup'],
		restoreMocks: true,
		coverage: { include: ['main.ts', 'render.ts'], reporter: ['text'] },
	},
});
