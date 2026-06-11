// OleapPageRuntime - 兼容层（支持无原生插件环境）
import { formatSdkError } from '@/utils/demo-runtime.js'
import { OleapBle } from '@/utils/oleap-ble-sdk.js'

const DEFAULT_LOG_LEVEL = 'debug'
let readyPromise = null

/**
 * 检测当前运行环境是否为 H5 浏览器或非原生环境
 */
export function isH5Environment() {
  // #ifdef H5
  return true
  // #endif
  // #ifndef H5
  return false
  // #endif
}

/**
 * 检查原生 SDK 是否可用
 */
function isNativeSdkAvailable() {
  return !!OleapBle
}

/**
 * 确保 SDK 就绪（自动处理所有环境）
 */
export function ensureOleapReady(options = {}) {
  if (!readyPromise) {
    readyPromise = new Promise((resolve, reject) => {
      // 非原生环境直接返回成功
      if (isH5Environment() || !isNativeSdkAvailable()) {
        resolve({ 
          h5Mode: true, 
          message: isH5Environment() ? 'H5 环境模式' : '模拟模式（无原生SDK）' 
        })
        return
      }

      // 原生环境：动态加载并初始化
      try {
        OleapBle.init({
          logLevel: options.logLevel || DEFAULT_LOG_LEVEL
        }).then(() => {
          resolve({ nativeMode: true, message: '原生模式已就绪' })
        }).catch((error) => {
          readyPromise = null
          reject(error)
        })
      } catch (e) {
        readyPromise = null
        reject(new Error('无法加载原生SDK: ' + e.message))
      }
    })
  }
  return readyPromise
}

export async function runOleapAction(page, action, options = {}) {
  const {
    errorKey = 'error',
    busyKey = '',
    skipWhenBusy = true,
    after = null,
    rethrow = false
  } = options

  if (busyKey && skipWhenBusy && page[busyKey]) {
    return null
  }

  try {
    if (busyKey) {
      page[busyKey] = true
    }
    if (errorKey) {
      page[errorKey] = ''
    }
    return await action()
  } catch (error) {
    if (errorKey) {
      page[errorKey] = formatOleapError(error)
    }
    if (rethrow) {
      throw error
    }
    return null
  } finally {
    if (typeof after === 'function') {
      after()
    }
    if (busyKey) {
      page[busyKey] = false
    }
  }
}

export function formatOleapError(error) {
  return formatSdkError(error) || '操作失败'
}

export function registerOleapDisposers(page, ...disposers) {
  if (!Array.isArray(page.disposers)) {
    page.disposers = []
  }
  page.disposers.push(...disposers.filter((dispose) => typeof dispose === 'function'))
}

export function disposeOleapDisposers(page) {
  const disposers = Array.isArray(page.disposers) ? page.disposers.splice(0) : []
  disposers.forEach((dispose) => {
    try {
      dispose()
    } catch (error) {}
  })
}

export function refreshOleapDiagnostics(page, options = {}) {
  try {
    if (!isH5Environment() && isNativeSdkAvailable()) {
      if (options.connectionKey !== false) {
        page[options.connectionKey || 'connection'] = OleapBle.getConnectionState()
      }
      if (options.diagnosticsKey !== false) {
        page[options.diagnosticsKey || 'diagnostics'] = OleapBle.getDiagnostics() || { events: [] }
      }
    }
  } catch (error) {}
}

export function copyOleapDiagnostics(diagnostics) {
  uni.setClipboardData({
    data: JSON.stringify(diagnostics || {}, null, 2)
  })
}

export function shortTime(value) {
  if (!value) {
    return ''
  }
  return `${value}`.slice(11, 19)
}

export function stringifyDetails(value) {
  if (value == null) {
    return '{}'
  }
  try {
    return JSON.stringify(value)
  } catch (error) {
    return `${value}`
  }
}
