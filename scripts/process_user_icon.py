from PIL import Image

src_path = "/home/ubuntu/cet6-app/dist/复古书籍耳机声波图标.png"
img = Image.open(src_path).convert("RGBA")

# 1. 压制 180x180 (iOS Apple Touch Icon 标准规格)
icon_180 = img.resize((180, 180), Image.Resampling.LANCZOS)
icon_180.save("/home/ubuntu/cet6-app/public/apple-touch-icon.png", "PNG", optimize=True)

# 2. 压制 192x192 与 512x512 PWA 规范图标
icon_192 = img.resize((192, 192), Image.Resampling.LANCZOS)
icon_192.save("/home/ubuntu/cet6-app/public/cet6-icon-192.png", "PNG", optimize=True)

icon_512 = img.resize((512, 512), Image.Resampling.LANCZOS)
icon_512.save("/home/ubuntu/cet6-app/public/cet6-icon-512.png", "PNG", optimize=True)

print("Icons resized and saved successfully!")
