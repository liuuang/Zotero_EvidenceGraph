"""Package real Zotero content captures; add captions outside the GIF image area."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / '.scaffold/readme-demo/raw'
OUT = ROOT / 'docs/public/assets'
QA = ROOT / '.scaffold/readme-demo/qa'
OUT.mkdir(parents=True, exist_ok=True)
QA.mkdir(parents=True, exist_ok=True)
NAMES = ['01-learning', '02-argument', '03-evidence', '04-planning', '05-layers', '06-reading']
for name in NAMES:
    with Image.open(RAW / f'{name}.png') as im:
        im.convert('RGB').save(OUT / f'{name}.png', optimize=True)

font_path = Path('C:/Windows/Fonts/msyh.ttc')
font = ImageFont.truetype(str(font_path), 23)
small = ImageFont.truetype(str(font_path), 17)
captions = [
    ('从当前判断出发', '实线框是当前选择；接下来只改变预选目标'),
    ('按住 ↑：预选上方的支持节点', '虚线框出现，当前选择仍留在中央'),
    ('保持 ↑，点按 →：顺时针切换', '候选从支持节点切换到反驳节点'),
    ('保持 ↑，再点按 →：继续切换', '候选切换到适用条件，仍未移动过去'),
    ('保持 ↑，点按 ←：逆时针返回', '候选回到反驳节点'),
    ('松开全部方向键：移动完成', '最后的候选成为当前选择，无需再次确认'),
]
frames = []
for i, (title, subtitle) in enumerate(captions):
    with Image.open(RAW / f'nav-{i:02}.png') as source:
        # Fixed crop removes the directory and blank edges, not graph content.
        im = source.convert('RGB').crop((230, 100, source.width - 5, source.height - 65))
    if im.width > 1100:
        im = im.resize((1100, round(im.height * 1100 / im.width)), Image.Resampling.LANCZOS)
    frame = Image.new('RGB', (im.width, im.height + 94), '#202126')
    frame.paste(im, (0, 94))
    draw = ImageDraw.Draw(frame)
    draw.text((24, 14), title, font=font, fill='#f0f2f7')
    draw.text((24, 53), subtitle, font=small, fill='#c5ccd9')
    frame.save(QA / f'frame-{i:02}.png')
    frames.append(frame)
frames[1].save(OUT / 'keyboard-preview.png', optimize=True)
# One shared palette prevents colors from changing between key frames.
palette_source = Image.new('RGB', (frames[0].width, frames[0].height * len(frames)))
for i, f in enumerate(frames): palette_source.paste(f, (0, i * f.height))
palette = palette_source.quantize(colors=256)
indexed = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
indexed[0].save(OUT / 'keyboard-navigation.gif', save_all=True, append_images=indexed[1:],
                duration=[1500, 1700, 1700, 1700, 1700, 2200], loop=0, optimize=True, disposal=2)
assert (OUT / 'keyboard-navigation.gif').stat().st_size < 5 * 1024 * 1024
for group, paths in [('screenshots', [OUT / f'{n}.png' for n in NAMES]),
                     ('navigation', [QA / f'frame-{i:02}.png' for i in range(6)])]:
    thumbs=[]
    for path in paths:
        im=Image.open(path).convert('RGB');im.thumbnail((680,440));thumbs.append(im)
    sheet=Image.new('RGB',(1360,3*480),'#151619')
    draw=ImageDraw.Draw(sheet)
    for i,im in enumerate(thumbs):
        x=(i%2)*680;y=(i//2)*480
        draw.text((x+12,y+5),paths[i].stem,font=small,fill='white');sheet.paste(im,(x,y+32))
    sheet.save(QA / f'{group}-contact.png')
print('Packaged six screenshots, one key frame and GIF:', (OUT/'keyboard-navigation.gif').stat().st_size, 'bytes')
