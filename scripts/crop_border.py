from PIL import Image

src = "/home/ubuntu/cet6-app/dist/apple-touch-icon.png"
im = Image.open(src)
print("Original size:", im.size)

# 原图有 1254x1254，边缘存在约 8%~10% 的白色边框和做旧白边。
# 我们进行内缩裁切 (Crop)，裁切掉外圈白边，只保留内部纯粹的米黄色纸张背景和主体图形。
w, h = im.size
crop_margin = int(w * 0.08) # 裁掉 8% 的外框白边

cropped = im.crop((crop_margin, crop_margin, w - crop_margin, h - crop_margin))

# 重新缩放到标准 180x180 (iPhone 标准)
im_180 = cropped.resize((180, 180), Image.Resampling.LANCZOS)
im_180.save("/home/ubuntu/cet6-app/public/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon.png", "PNG", optimize=True)
im_180.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon-precomposed.png", "PNG", optimize=True)

# 192x192
im_192 = cropped.resize((192, 192), Image.Resampling.LANCZOS)
im_192.save("/home/ubuntu/cet6-app/public/cet6-icon-192.png", "PNG", optimize=True)
im_192.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-icon-192.png", "PNG", optimize=True)

print("Border cropped and icons saved successfully!")
