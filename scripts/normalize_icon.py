from PIL import Image

src = "/home/ubuntu/.hermes-personal/briefing-site/public/files/apple-touch-icon.png"
im = Image.open(src)
print("Mode:", im.mode, "Size:", im.size)

# 确保转换为标准的无透明通道 RGB（米白实底）
# iOS Safari 在添加主屏幕时，如果图标是 1254x1254 或带 Alpha 通道，极易因为下载超时或透明通道解析失败而降级为默认灰底首字母 "C"
# 必须生成标准尺寸：180x180 (iPhone) 和 120x120，且模式为纯 RGB
im_rgb = Image.new("RGB", im.size, (245, 244, 237))
if im.mode in ("RGBA", "LA"):
    im_rgb.paste(im, mask=im.split()[-1])
else:
    im_rgb.paste(im)

for sz in [180, 192, 120]:
    resized = im_rgb.resize((sz, sz), Image.Resampling.LANCZOS)
    if sz == 180:
        resized.save("/home/ubuntu/cet6-app/public/apple-touch-icon.png", "PNG", optimize=True)
        resized.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/apple-touch-icon.png", "PNG", optimize=True)
        resized.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon.png", "PNG", optimize=True)
        resized.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon-precomposed.png", "PNG", optimize=True)
    elif sz == 192:
        resized.save("/home/ubuntu/cet6-app/public/cet6-icon-192.png", "PNG", optimize=True)
        resized.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-icon-192.png", "PNG", optimize=True)

print("Icons normalized to strict RGB 180x180!")
