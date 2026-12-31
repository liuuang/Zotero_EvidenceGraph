"""Package captured PDF and drop states without altering the captured interface."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / '.scaffold/readme-demo/raw'
OUT = ROOT / 'docs/public/assets'
QA = ROOT / '.scaffold/readme-demo/qa'
OUT.mkdir(parents=True, exist_ok=True)
QA.mkdir(parents=True, exist_ok=True)
font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 24)
small = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 18)
groups = {
    'pdf-preview': ('pdf', [
        ('文献与证据都可以回看 PDF', '演示材料为专门制作的两页 PDF，非真实论文'),
        ('悬停文献节点：预览 PDF 首页', '页面由插件实际渲染，直接在画布旁查看'),
        ('悬停证据节点：预览摘录所在页', '此证据定位到第 2 页，并显示原文与来源'),
    ]),
    'zotero-drag-drop': ('drop', [
        ('从 Zotero 文献列表开始', '选中要添加的文献，将它拖向 ResearchGraph 标签页'),
        ('拖入画布空白处', '这是拖放前的画布；在希望放置的位置松手'),
        ('松手后，自动生成文献节点', '真实拖放处理结果：已添加 1 篇文献，并保留 Zotero 来源关联'),
    ]),
}
for name, (prefix, captions) in groups.items():
    frames = []
    for i, (title, subtitle) in enumerate(captions):
        with Image.open(RAW / f'{prefix}-{i:02}.png') as source:
            im = source.convert('RGB')
        frame = Image.new('RGB', (im.width, im.height + 100), '#202126')
        frame.paste(im, (0, 100))
        draw = ImageDraw.Draw(frame)
        draw.text((24, 13), title, font=font, fill='#f0f2f7')
        draw.text((24, 55), subtitle, font=small, fill='#c5ccd9')
        frame.save(QA / f'{name}-{i:02}.png')
        frames.append(frame)
    source = Image.new('RGB', (frames[0].width, sum(f.height for f in frames)))
    y = 0
    for frame in frames:
        source.paste(frame, (0, y))
        y += frame.height
    palette = source.quantize(colors=256)
    indexed = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
    path = OUT / f'{name}.gif'
    indexed[0].save(path, save_all=True, append_images=indexed[1:], duration=[2200, 3000, 4000], loop=0, optimize=True, disposal=2)
    assert path.stat().st_size < 5 * 1024 * 1024
    print(name, path.stat().st_size, 'bytes')
