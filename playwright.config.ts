import { defineConfig } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = process.env.PW_DATA ??= mkdtempSync(join(tmpdir(),'spieltisch-test-'))
export default defineConfig({testDir:'tests',workers:1,use:{channel:'chrome',baseURL:'http://127.0.0.1:43172'},webServer:{command:'npm run build -- --outDir .test-dist && node server/start.ts',url:'http://127.0.0.1:43172',env:{BUILD_DIR:'.test-dist',PORT:'43172',DATA_DIR:dir},reuseExistingServer:false}})
