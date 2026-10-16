import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { viteSingleFile } from 'vite-plugin-singlefile'
import path from 'path'

function optimizeSplashDelivery() {
  return {
    name: 'optimize-splash-delivery',
    enforce: 'post' as const,
    generateBundle(_options: any, bundle: any) {
      for (const name of Object.keys(bundle)) {
        if (name.endsWith('.html')) {
          const htmlChunk = bundle[name]
          let html = htmlChunk.source

          // 1. 查找并提取内联的应用样式 (Style 1，约 82KB)
          // 保持 Style 0 (仅 2KB 的开屏专用内联样式) 在 <head> 中
          const styleMatches = [...html.matchAll(/<style[\s\S]*?<\/style>/g)]
          let appStyleTag = ''
          if (styleMatches.length > 1) {
            // 第二个 style 标签是构建生成的完整应用 CSS
            appStyleTag = styleMatches[1][0]
            const styleIndex = html.indexOf(appStyleTag)
            if (styleIndex !== -1) {
              html = html.slice(0, styleIndex) + html.slice(styleIndex + appStyleTag.length)
            }
          }

          // 2. 查找并提取内联的巨大 JS Bundle (约 2.7MB)
          const scriptMatch = html.match(/<script type="module" crossorigin>[\s\S]*?<\/script>/)
          let scriptTag = ''
          if (scriptMatch) {
            scriptTag = scriptMatch[0]
            const scriptIndex = html.indexOf(scriptTag)
            if (scriptIndex !== -1) {
              html = html.slice(0, scriptIndex) + html.slice(scriptIndex + scriptTag.length)
            }
          }

          // 3. 将完整应用 CSS 和 JS Bundle 移至 #splash-screen 之后、</body> 之前
          // 这样 HTML 首包 (前 5KB) 仅包含 <head> 开屏 CSS 与 <body> 开屏 DOM 结构，实现 0 毫秒首屏直出
          const bodyCloseIndex = html.lastIndexOf('</body>')
          if (bodyCloseIndex !== -1) {
            const injections = (appStyleTag ? `  ${appStyleTag}\n` : '') +
              (scriptTag ? `  ${scriptTag}\n` : '')
            html = html.slice(0, bodyCloseIndex) + injections + html.slice(bodyCloseIndex)
          }

          htmlChunk.source = html
        }
      }
    }
  }
}

export default defineConfig({
  base: './',
  plugins: [vue(), viteSingleFile(), optimizeSplashDelivery()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  server: {
    proxy: { '/api/auth': 'http://127.0.0.1:8080', '/api/sync': 'http://127.0.0.1:8080' },
    port: 5173,
    host: '0.0.0.0'
  }
})
