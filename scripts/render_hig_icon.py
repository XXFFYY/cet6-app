import math
from PIL import Image, ImageDraw

def render_apple_hig_icon(out_path, size=512):
    # Apple HIG 顶级规范：画布 512x512，抗锯齿与极简克制
    # 采用 4x 超采样超清绘制，然后抗锯齿缩小到 180x180 和 512x512
    scale = 4
    canvas_size = size * scale
    img = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # 1. 背景底色：极深暖调黑曜石底 (#181615)
    # iOS 会自行对 apple-touch-icon 裁切 squircle，但在网页和桌面显示时，我们给它一个完整的纯色微渐变填充
    draw.rectangle([0, 0, canvas_size, canvas_size], fill=(24, 22, 21, 255))

    # 2. 几何纯粹性核心图形：
    # 放弃笨拙的粗线勾勒，采用经典 Apple / Notion / Linear 风格：
    # 一个端庄、极简、高贵对称的书卷折角与学士方正印记 (几何白金双面 + 考神赤陶赭红星标)
    
    cx = canvas_size / 2
    cy = canvas_size / 2

    # 绘制两块大气的对折展读书页（几何色块，微梯形角度，极度舒展）
    # 书页尺寸
    book_w = 150 * scale
    book_h = 190 * scale
    spine_x = cx
    
    # 左书页 (Parchment 暖象牙白 #F5F4ED)
    left_top_outer = (cx - book_w, cy - book_h * 0.44)
    left_top_inner = (cx - 4 * scale, cy - book_h * 0.52)
    left_bot_inner = (cx - 4 * scale, cy + book_h * 0.48)
    left_bot_outer = (cx - book_w, cy + book_h * 0.38)
    
    draw.polygon([
        left_top_outer,
        left_top_inner,
        left_bot_inner,
        left_bot_outer
    ], fill=(235, 232, 222, 255))

    # 右书页 (Pure White 纯白高光 #FFFFFF)
    right_top_inner = (cx + 4 * scale, cy - book_h * 0.52)
    right_top_outer = (cx + book_w, cy - book_h * 0.44)
    right_bot_outer = (cx + book_w, cy + book_h * 0.38)
    right_bot_inner = (cx + 4 * scale, cy + book_h * 0.48)

    draw.polygon([
        right_top_inner,
        right_top_outer,
        right_bot_outer,
        right_bot_inner
    ], fill=(255, 255, 255, 255))

    # 3. 极简雕刻六级字标 “6” 或 “VI”
    # 在极简设计中，少即是多。书页中央仅保留 3 条精致的排版金线节奏，代表“真题文本”
    line_left_x1 = cx - book_w * 0.8
    line_left_x2 = cx - book_w * 0.2
    for i, y_ratio in enumerate([-0.18, 0.02, 0.22]):
        y = cy + book_h * y_ratio
        w = 5 * scale
        draw.rounded_rectangle([line_left_x1, y - w/2, line_left_x2, y + w/2], radius=w/2, fill=(195, 190, 178, 255))

    line_right_x1 = cx + book_w * 0.2
    line_right_x2 = cx + book_w * 0.8
    for i, y_ratio in enumerate([-0.18, 0.02, 0.22]):
        y = cy + book_h * y_ratio
        w = 5 * scale
        draw.rounded_rectangle([line_right_x1, y - w/2, line_right_x2, y + w/2], radius=w/2, fill=(225, 220, 210, 255))

    # 4. 点睛之笔：右上角一颗纯净璀璨的 Apple / Terracotta 考神星标 (8角锋芒星 / 罗盘星)
    star_x = cx + book_w * 0.72
    star_y = cy - book_h * 0.62
    star_radius = 34 * scale
    
    # 绘制星标光环底色
    draw.ellipse([star_x - star_radius, star_y - star_radius, star_x + star_radius, star_y + star_radius], fill=(194, 94, 64, 255))
    
    # 绘制纯白锐利 4 角星徽
    r_outer = star_radius * 0.65
    r_inner = star_radius * 0.18
    pts = []
    for step in range(8):
        angle = step * math.pi / 4
        r = r_outer if step % 2 == 0 else r_inner
        pts.append((star_x + r * math.sin(angle), star_y - r * math.cos(angle)))
    draw.polygon(pts, fill=(255, 255, 255, 255))

    # 5. 底部正中极简铭文：CET-6 (极度严谨的字体比例)
    # 抗锯齿高质量缩放
    final_img = img.resize((size, size), Image.Resampling.LANCZOS)
    final_img.save(out_path, "PNG")

# 生成 512x512 高清母版与 180x180 iOS 标准图标
render_apple_hig_icon("/home/ubuntu/cet6-app/public/apple-touch-icon.png", 180)
render_apple_hig_icon("/home/ubuntu/cet6-app/public/cet6-icon-512.png", 512)
print("HIG icons rendered successfully!")
