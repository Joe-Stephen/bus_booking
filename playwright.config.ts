import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const windowsChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const useWindowsChrome = process.platform === 'win32' && fs.existsSync(windowsChrome);

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    viewport: { width: 390, height: 844 },
    ...(useWindowsChrome
      ? {
          launchOptions: {
            executablePath: windowsChrome,
          },
        }
      : {}),
  },
});
