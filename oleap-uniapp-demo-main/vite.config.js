import { defineConfig } from 'vite'
import uniPlugin from '@dcloudio/vite-plugin-uni'

// @dcloudio/vite-plugin-uni has CJS/ESM interop quirk:
// default export is { default: actualPlugin, runDev, runBuild, ... }
const uni = uniPlugin.default || uniPlugin

export default defineConfig({
  plugins: [uni()],
  define: {
    'process.env': {}
  }
})
