import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './browser-tests',
  snapshotPathTemplate: '{testDir}/screenshots/baseline/{projectName}.png',
  fullyParallel: false,
  workers: 1,
  use: { browserName: 'chromium', channel: 'chrome', baseURL: 'http://127.0.0.1:5187', launchOptions: { args: ['--no-proxy-server'] } },
  projects: [
    { name: '1366x768', use: { viewport: { width: 1366, height: 768 } } },
    { name: '1920x1080', use: { viewport: { width: 1920, height: 1080 } } }
  ],
  webServer: { command: 'npm run dev -w frontend -- --host 127.0.0.1 --port 5187', url: 'http://127.0.0.1:5187', reuseExistingServer: false, timeout: 30000 },
  reporter: 'list'
});
