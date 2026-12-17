import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE_PATH ?? '/VEX_PLC/',
  // Two static pages: the ladder editor, and the MakersDeck converter at makersdeck/.
  build: { rolldownOptions: { input: ['index.html', 'makersdeck/index.html'] } },
  test: { include: ['tests/**/*.test.ts'] },
});
