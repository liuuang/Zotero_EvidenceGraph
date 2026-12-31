"""Create clearly labelled, original PDF pages for the disposable UI fixture."""
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

pdfmetrics.registerFont(TTFont('Demo', 'C:/Windows/Fonts/msyh.ttc', subfontIndex=0))
path = Path(__file__).with_name('demo-material.pdf')
c = canvas.Canvas(str(path), pagesize=(420, 540))
c.setTitle('ResearchGraph 演示材料（非真实论文）')
c.setAuthor('ResearchGraph Demo')
for page, title, lines in [
    (1, '学习策略比较记录', ['这是专门制作的功能演示材料。', '不包含真实研究数据或研究结论。', '', '记录时分别关注', '· 即时表现', '· 延迟表现', '· 练习间隔']),
    (2, '证据摘录所在页', ['演示摘录', '比较学习策略时，应分别记录', '即时表现与延迟表现，', '并说明练习间隔。', '', '此页用于演示证据节点定位 PDF。', '请勿将本材料作为研究依据。']),
]:
    c.setFillColorRGB(.12, .18, .3)
    c.rect(0, 458, 420, 82, fill=1, stroke=0)
    c.setFillColorRGB(1, 1, 1)
    c.setFont('Demo', 12)
    c.drawString(32, 509, '演示材料 / 非真实论文')
    c.setFont('Demo', 22)
    c.drawString(32, 476, title)
    c.setFillColorRGB(.12, .15, .2)
    c.setFont('Demo', 16)
    for i, line in enumerate(lines):
        c.drawString(32, 412 - i * 36, line)
    c.setFont('Demo', 10)
    c.drawString(32, 24, f'ResearchGraph 功能演示 · 第 {page} 页')
    c.showPage()
c.save()
print(path)
