# 生成程序图标：粉色圆角方块 + 白色播放三角（小尺寸只留三角，保证 16px 也认得出）
# 输出 src/assets/icon.ico（多尺寸）、src/assets/icon.png（512，给窗口用）
import os
from PIL import Image, ImageDraw

BASE = 1024
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'src', 'assets')

TOP = (240, 138, 166)      # #f08aa6 浅粉
BOTTOM = (226, 87, 143)    # #e2578f 主题粉
WHITE = (255, 255, 255)


def rounded_gradient(size, radius_ratio=0.225):
    """竖向渐变的圆角方块，带 4x 超采样做抗锯齿"""
    ss = 4
    w = size * ss
    grad = Image.new('RGB', (1, w))
    px = grad.load()
    for y in range(w):
        t = y / max(1, w - 1)
        px[0, y] = (
            round(TOP[0] + (BOTTOM[0] - TOP[0]) * t),
            round(TOP[1] + (BOTTOM[1] - TOP[1]) * t),
            round(TOP[2] + (BOTTOM[2] - TOP[2]) * t),
        )
    grad = grad.resize((w, w))
    mask = Image.new('L', (w, w), 0)
    d = ImageDraw.Draw(mask)
    r = int(w * radius_ratio)
    d.rounded_rectangle([0, 0, w - 1, w - 1], radius=r, fill=255)
    img = Image.new('RGBA', (w, w), (0, 0, 0, 0))
    img.paste(grad, (0, 0), mask)
    return img.resize((size, size), Image.LANCZOS)


def draw_mark(img, size):
    """白色播放三角；尺寸够大时外面再套一圈白色圆角画框"""
    ss = 4
    w = size * ss
    big = img.resize((w, w), Image.LANCZOS)
    d = ImageDraw.Draw(big)
    if w >= 96 * ss:
        inset = int(w * 0.175)
        lw = max(2, int(w * 0.055))
        d.rounded_rectangle([inset, inset, w - 1 - inset, w - 1 - inset],
                            radius=int(w * 0.13), outline=WHITE, width=lw)
        cx, cy = w * 0.5, w * 0.5
        h = w * 0.17
    else:
        cx, cy = w * 0.5, w * 0.5
        h = w * 0.34
    # 三角形稍微右移一点，视觉才居中
    d.polygon([(cx - h * 0.9, cy - h), (cx - h * 0.9, cy + h), (cx + h * 1.1, cy)], fill=WHITE)
    return big.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    sizes = [16, 24, 32, 48, 64, 128, 256, 512]
    frames = []
    for s in sizes:
        im = draw_mark(rounded_gradient(s), s)
        frames.append(im)
        if s == 512:
            im.save(os.path.join(OUT_DIR, 'icon.png'))
    ico = os.path.join(OUT_DIR, 'icon.ico')
    frames[-1].save(ico, format='ICO', sizes=[(s, s) for s in sizes[:-1]], append_images=frames[:-1])
    print('ok', ico, os.path.getsize(ico))


if __name__ == '__main__':
    main()