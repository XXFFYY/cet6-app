# 音频会话与 Web Audio 短发音

本实现取代此前短音频使用 `ambient` 和 HTMLAudioElement 的主路径。`ambient` 遵守 iOS 静音开关，不适合本次要求的静音模式外放。

单词、词典和例句发音先同步请求 `playback`、唤醒单例 AudioContext，清空本页 MediaSession 的 metadata、播放状态与听力 action handlers，再从同源 `/api/audio-proxy?url=...` 获取有道/扇贝录音。解码后的 AudioBuffer 使用独立 BufferSource 直接连接 destination；音源不经过保活节点的零增益路径，也不创建短音频媒体元素。自然结束驱动原有播放状态和单词→例句链式播放；取消与旧请求完成不触发下一段。

解码缓存使用 LRU，最多 48 个缓冲、16 MiB PCM；并发同 URL 请求共享，最多 8 个在途请求。获取与解码每次等待上限 5 秒，最多重试 2 次（300/600 毫秒退避），失败不缓存；单条响应最多接受 8 MiB。预加载共用上限 3 个后台工作器，只解码、不唤醒音频设备、不改变媒体会话。根组件卸载会停止、断开音源，清空缓存并取消请求。首次交互唤醒的零采样、零增益循环仍与短发音共用上下文，后台/BFCache 时挂起，返回前台恢复。

Web Audio 不可用、代理/解码失败或上下文受限时，依次降级为原有 HTMLAudioElement 和仅限单词的 TTS。iOS 设备无法选择 `playback`（例如 iOS 17 之前）时直接使用媒体元素降级，以免成功解码却被静音开关静音。HTMLAudioElement 降级可能产生系统 Now Playing 展示，这是保留发音可用性的取舍，不能声明所有降级环境均绝不显示灵动岛。

听力长音频继续使用原有 HTMLAudioElement 和完整 MediaSession 标题、播放、暂停、快进快退。暂停、结束、错误、切卷和离场清理控制并返回空闲 `ambient`；下一次短发音重新选择 `playback`。媒体焦点机制取消先前的短播放；迟到请求不改变听力的元数据或播放状态。

## 平台边界与验证

- [WebKit 的静音开关说明](https://bugs.webkit.org/show_bug.cgi?id=237322) 指出 iOS 17 起可用 `navigator.audioSession.type = 'playback'` 避免 Web Audio 被静音开关静音。
- [W3C Audio Session 草案](https://www.w3.org/TR/audio-session/) 未提供网页锁定物理音量键路由或禁止系统灵动岛的接口。`playback` 可能与其他应用争夺音频会话；不能沿用此前 ambient 模式下的后台音乐混音承诺。
- 自动化检查真实 AudioContext 解码/播放、MediaSession none/null、取消隔离和听力控制。Linux WebKit 与 AudioSession shim 不等于 iOS 真机，静音开关、外放与灵动岛仍须真机验收。

```bash
node tests/unit/test_webaudio.cjs
node tests/unit/test_audio_session.cjs
npm run test:review
npm run test:shanbay
npm run build
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_audio_session.cjs
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright BROWSER=webkit node tests/e2e/test_audio_session.cjs
python3 scripts/publish_ground_truth.py
PLAYWRIGHT_MODULE=/tmp/hermes-center-browser/node_modules/playwright node tests/e2e/test_webaudio_live.cjs
```

`verification/verify_study_p4.cjs` 与 step3 明确强制旧 HTMLAudio 路径，验证兼容降级的原生结束与重播行为；主 Web Audio 链路由新的浏览器测试单独覆盖。
