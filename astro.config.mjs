// @ts-check
import { defineConfig } from 'astro/config';

// Fully static: the collection lives in each visitor's browser, so there is no server.
export default defineConfig({
  site: 'https://hawas-tracker.vercel.app',
  output: 'static',
  server: { host: '127.0.0.1', port: 4321 },
});
