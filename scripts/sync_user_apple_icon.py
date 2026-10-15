from PIL import Image

src = "/home/ubuntu/.hermes-personal/briefing-site/public/files/apple-touch-icon.png"
im = Image.open(src).convert("RGB")

# 1. 严格缩放到 iOS 标准 180x180 (iPhone)
im_180 = im.resize((180, 180), Image.Resampling.LANCZOS)
im_180.save("/home/ubuntu/cet6-app/public/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon-precomposed.png", "PNG", optimize=True)

# 2. 192x192 与 512x512
im_192 = im.resize((192, 192), Image.Resampling.LANCZOS)
im_192.save("/home/ubuntu/cet6-app/public/cet6-icon-192.png", "PNG", optimize=True)
im_192.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-icon-192.png", "PNG", optimize=True)

print("Icon standardized to 180x180 across all locations!")
