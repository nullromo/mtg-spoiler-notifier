import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
    build: { emptyOutDir: true, outDir: '../dist' },
    plugins: [react()],
    root: 'web',
    server: { proxy: { '/api': 'http://localhost:4010' } },
});
