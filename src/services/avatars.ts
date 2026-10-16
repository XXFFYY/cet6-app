export const AVATAR_PRESETS = [
  { key: 'clay', label: '陶土 · 拱门', background: '#ead2c3', foreground: '#a5543d' },
  { key: 'sage', label: '鼠尾草 · 山丘', background: '#dce3d5', foreground: '#66775b' },
  { key: 'ocean', label: '海蓝 · 波纹', background: '#d5e3e9', foreground: '#4d778b' },
  { key: 'sand', label: '暖沙 · 日落', background: '#efe1c5', foreground: '#ac8148' },
  { key: 'iris', label: '鸢尾 · 花瓣', background: '#e3dded', foreground: '#847097' },
  { key: 'rose', label: '蔷薇 · 月牙', background: '#eedbde', foreground: '#ae727e' },
  { key: 'slate', label: '岩灰 · 方石', background: '#dce0e2', foreground: '#65747c' },
  { key: 'citrus', label: '柑橘 · 星光', background: '#efe6ca', foreground: '#a08a43' }
] as const

export function avatarPreset(key?: string) { return AVATAR_PRESETS.find(preset => preset.key === key) }
