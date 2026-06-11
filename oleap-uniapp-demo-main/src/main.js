// 全局兜底：非 APP 环境定义空 plus 对象避免编译报错
// #ifndef APP-PLUS
if (typeof globalThis !== 'undefined' && !globalThis.plus) {
  globalThis.plus = { os: { name: '' }, io: null, speech: null, runtime: null }
}
// #endif

import { createSSRApp } from 'vue'
import App from './App.vue'

export function createApp() {
  const app = createSSRApp(App)
  return {
    app
  }
}

