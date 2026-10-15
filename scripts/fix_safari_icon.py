from PIL import Image

src = "/home/ubuntu/cet6-app/dist/复古书籍耳机声波图标.png"
im = Image.open(src).convert("RGB") # 必须为实底 RGB，Safari 不允许纯透明或非标 RGBA
print("Original size:", im.size)

# 生成 180x180 (iPhone 标准)
im_180 = im.resize((180, 180), Image.Resampling.LANCZOS)
im_180.save("/home/ubuntu/cet6-app/public/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon-precomposed.png", "PNG", optimize=True)

# 生成 192x192
im_192 = im.resize((192, 192), Image.Resampling.LANCZOS)
im_192.save("/home/ubuntu/cet6-app/public/cet6-icon-192.png", "PNG", optimize=True)
im_192.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-icon-192.png", "PNG", optimize=True)

# 生成 512x512
im_512 = im.resize((512, 512), Image.Resampling.LANCZOS)
im_512.save("/home/ubuntu/cet6-app/public/cet6-icon-512.png", "PNG", optimize=True)
im_512.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-icon-512.png", "PNG", optimize=True)

print("Icons processed successfully as RGB!")
