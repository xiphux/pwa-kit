import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.spec.ts'],
    coverage: {
      include: ['src/**'],
      // Just under where it stands. Raise them as it grows.
      thresholds: { statements: 97, branches: 95, functions: 92, lines: 99 },
    },
  },
});
