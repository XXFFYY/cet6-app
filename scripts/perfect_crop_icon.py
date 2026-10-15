from PIL import Image

src = "/home/ubuntu/cet6-app/dist/apple-touch-icon.png"
im = Image.open(src).convert("RGB")
w, h = im.size
print("Source size:", w, h)

# 寻找不是白色/浅色背景的真实内容边界 (Bounding box of non-background)
# 采样边缘像素作为背景色
bg_sample = im.getpixel((5, 5))
print("Background sample at (5,5):", bg_sample)

# 阈值计算：与浅米色背景有明显色差的像素（黑色耳机、线条、红印章）
diff_threshold = 35 # 颜色差异距离
min_x, max_x = w, 0
min_y, max_y = h, 0

for y in range(h):
    for x in range(w):
        r, g, b = im.getpixel((x, y))
        diff = abs(r - bg_sample[0]) + abs(g - bg_sample[1]) + abs(b - bg_sample[2])
        if diff > diff_threshold:
            if x < min_x: min_x = x
            if x > max_x: max_x = x
            if y < min_y: min_y = y
            if y > max_y: max_y = y

print(f"Content bbox: x=[{min_x}, {max_x}], y=[{min_y}, {max_y}]")

# 我们提取内容主体，并在四周补充均匀纯粹的实底背景色 (bg_sample)
# 保证在 iOS 自动裁切 rounded rectangle 时，主体刚好填满而不留怪异白圈
content_w = max_x - min_x
content_h = max_y - min_y
content_img = im.crop((min_x, min_y, max_x, max_y))

# 目标正方形画布：标准 180x180
# 留出 12% 的 iOS 安全边距 (Safe Area)
target_size = 180
safe_padding = int(target_size * 0.12) # 约 21px
avail_size = target_size - safe_padding * 2

# 等比例缩放内容
scale = min(avail_size / content_w, avail_size / content_h)
new_w = int(content_w * scale)
new_h = int(content_h * scale)
content_resized = content_img.resize((new_w, new_h), Image.Resampling.LANCZOS)

# 创建纯粹纯净背景画布 (完全一致的米白实底背景色)
final_icon = Image.new("RGB", (target_size, target_size), bg_sample)
paste_x = (target_size - new_w) // 2
paste_y = (target_size - new_h) // 2
final_icon.paste(content_resized, (paste_x, paste_y))

# 保存到所有必要路径
final_icon.save("/home/ubuntu/cet6-app/public/apple-touch-icon.png", "PNG", optimize=True)
final_icon.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/apple-touch-icon.png", "PNG", optimize=True)
final_icon.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon.png", "PNG", optimize=True)
final_icon.save("/home/ubuntu/.hermes-personal/briefing-site/public/apple-touch-icon-precomposed.png", "PNG", optimize=True)

# 192x192
icon_192 = final_icon.resize((192, 192), Image.Resampling.LANCZOS)
icon_192.save("/home/ubuntu/cet6-app/public/cet6-icon-192.png", "PNG", optimize=True)
icon_192.save("/home/ubuntu/.hermes-personal/briefing-site/public/files/cet6-icon-192.png", "PNG", optimize=True)

print("Icon perfectly trimmed and padded with seamless background!")
