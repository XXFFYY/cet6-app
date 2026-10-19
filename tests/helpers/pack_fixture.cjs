// 测试夹具：内容包分块改为按需加载后，纯 Node / 本地静态服务器场景需要显式提供分块。
const fs = require('node:fs')
const path = require('node:path')
const packRoot = path.resolve(__dirname, '../../public/data/packs/cet6-builtin')
const chunkFile = { reading: 'reading.json', sectionAB: 'section_ab.json', listening: 'listening.json' }

/** 把磁盘上的分块注入已打包的 packLoader（api 需导出 primePaperUnit），paperIds 为空则不注入。 */
function primeFromDisk(api, paperIds, kinds = Object.keys(chunkFile)) {
  for (const paperId of paperIds) for (const kind of kinds) {
    const file = path.join(packRoot, 'papers', paperId, chunkFile[kind])
    if (fs.existsSync(file)) api.primePaperUnit(kind, paperId, JSON.parse(fs.readFileSync(file, 'utf8')))
  }
}

/** 本地 http 服务器里的 /data/packs/* 路由：命中返回 true。 */
function servePack(req, res) {
  const match = /^\/data\/packs\/cet6-builtin\/([^?]+)/.exec(req.url || '')
  if (!match) return false
  const file = path.resolve(packRoot, decodeURIComponent(match[1]))
  if (!file.startsWith(packRoot + path.sep) || !fs.existsSync(file)) { res.statusCode = 404; res.end('not found'); return true }
  res.setHeader('Content-Type', 'application/json')
  fs.createReadStream(file).pipe(res)
  return true
}

/** Node 下没有站点根：让 `/data/...` 形式的相对地址从 public/ 读取，使真实 paperStore 能在 Node 里经内容包加载器取分块。 */
function installNodeFetch() {
  const real = globalThis.fetch
  const publicRoot = path.resolve(__dirname, '../../public')
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url
    if (typeof url !== 'string' || !url.startsWith('/')) return real(input, init)
    const file = path.resolve(publicRoot, '.' + url.split('?')[0])
    if (!file.startsWith(publicRoot + path.sep) || !fs.existsSync(file)) return new Response('not found', { status: 404 })
    return new Response(fs.readFileSync(file), { status: 200 })
  }
}

module.exports = { primeFromDisk, servePack, installNodeFetch, packRoot }
