import {defineConfig} from '@playwright/test'
import {primaryData} from './tests/test-environment.ts'

process.env.PW_DATA=primaryData()
export default defineConfig({testDir:'tests',workers:1,use:{channel:'chrome',baseURL:'http://127.0.0.1:43172'},
  webServer:{command:'node tests/start-server.ts',wait:{stdout:/^Spieltisch bereit auf http:\/\/127\.0\.0\.1:43172$/m},reuseExistingServer:false}})
