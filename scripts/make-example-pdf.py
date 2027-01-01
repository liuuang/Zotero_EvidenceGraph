"""生成默认项目（教程）用的示例 PDF：ResearchGraph 设计说明。

用法：python scripts/make-example-pdf.py [字体文件]
输出：addon/content/example/researchgraph-guide.pdf

不给字体时用 PyMuPDF 自带的 Droid Sans Fallback（Apache 2.0，可以嵌入并随插件分发），只嵌入用到的字。
证据的原文摘录要和这里的句子逐字一致（见 src/domain/example.ts），改了文字要两边一起改。
"""

import sys
import unicodedata
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "addon" / "content" / "example" / "researchgraph-guide.pdf"

TITLE = "ResearchGraph 设计说明"
SUBTITLE = "教程示例文档。这份文档随插件附带，用来演示“文献”和“证据”两种节点；内容是 ResearchGraph 要解决的问题和设计上的取舍。"

PAGES = [
    [
        ("h", "一、问题"),
        ("p", "Zotero 擅长管理文献本身：题录、PDF、标注和笔记都按篇组织。"),
        ("p", "研究中的推理却跨越多篇文献：一个主张往往要几篇文献共同支持，也可能被另一篇反驳。"),
        ("p", "当研究者回头检查一个结论时，常常找不到它最初依据的是哪一段原文。"),
        ("h", "二、目标"),
        ("p", "ResearchGraph 把研究问题、想法、假设、主张和证据画成一张图，每条连线写明两者是什么关系。"),
        ("p", "每一条证据都保存原文摘录和页码，可以从图上一键跳回 PDF 中的位置。"),
    ],
    [
        ("h", "三、设计取舍"),
        ("p", "所有修改都记录在操作历史里，可以随时查看、比较和撤销。"),
        ("p", "插件不内置 AI；用户可以用自己的 AI 客户端，通过 MCP 读取和修改图谱。"),
        ("p", "图谱数据存放在独立的数据库里，不改动 Zotero 自己的文献数据。"),
        ("h", "四、局限"),
        ("p", "画图本身需要时间，对只有几篇文献的小问题未必划算。"),
        ("p", "图谱只是整理思路的辅助，不能代替阅读原文。"),
    ],
]


def main(font_path: str | None) -> None:
    # 默认用 PyMuPDF 自带的 Droid Sans Fallback（Apache 2.0，常规粗细）。
    # Noto Sans SC 的可变字体默认是最细的 Thin，不适合正文。
    font = pymupdf.Font(fontfile=font_path) if font_path else pymupdf.Font("china-s")
    buffer = font.buffer
    doc = pymupdf.open()
    width, height = pymupdf.paper_size("a4")
    margin = 64
    def write(page, y: float, text: str, size: float, color=(0, 0, 0)) -> float:
        """按字逐个排：中文没有空格可断，按宽度折行。返回排完后的纵坐标。"""
        writer = pymupdf.TextWriter(page.rect, color=color)
        x, line_y = margin, y + size
        for char in text:
            advance = font.text_length(char, fontsize=size)
            if x + advance > width - margin:
                x, line_y = margin, line_y + size * 1.6
            writer.append((x, line_y), char, font=font, fontsize=size)
            x += advance
        writer.write_text(page)
        return line_y + size * 0.6

    for index, blocks in enumerate(PAGES):
        page = doc.new_page(width=width, height=height)
        y = margin
        if index == 0:
            y = write(page, y, TITLE, 20) + 6
            y = write(page, y, SUBTITLE, 10, (0.4, 0.4, 0.4)) + 18
        for kind, text in blocks:
            y = write(page, y + (8 if kind == "h" else 0), text, 14 if kind == "h" else 11.5)
            y += 10
        footer = f"— {index + 1} —"
        writer = pymupdf.TextWriter(page.rect, color=(0.5, 0.5, 0.5))
        writer.append(((width - font.text_length(footer, fontsize=9)) / 2, height - 30), footer, font=font, fontsize=9)
        writer.write_text(page)
    doc.set_metadata({"title": TITLE, "author": "ResearchGraph", "subject": "ResearchGraph tutorial"})
    doc.subset_fonts()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT, garbage=4, deflate=True)
    # 自检：每一段都要能原样抽出来，证据的摘录靠它在 PDF 里定位。
    # 空格会抽成不换行空格、行尾换行会断开；插件找原文时忽略所有空白，这里也一样。
    squeeze = lambda s: "".join(unicodedata.normalize("NFKC", s).split())
    text = squeeze("".join(p.get_text() for p in pymupdf.open(OUT)))
    for blocks in PAGES:
        for _, sentence in blocks:
            if squeeze(sentence) not in text:
                raise SystemExit(f"not extractable as written: {sentence}")
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
    del font


def make_english() -> None:
    title = "EvidenceGraph Design Guide"
    quote = "Arrange the main argument in a single path and place evidence and sources alongside it."
    sections = [
        ("Why use an evidence graph?", [
            "Zotero organizes references, PDFs, annotations, and notes by item. A research argument often draws on several papers.",
            "EvidenceGraph connects questions, ideas, and actions to the evidence behind them."
        ]),
        ("Build your first graph", [
            quote,
            "Create a question, link an idea, and add an action. Link a Zotero reference and select a passage in its PDF to create evidence."
        ]),
        ("Check where a claim comes from", [
            "An evidence record keeps the quoted text and page number so you can return to the source.",
            "Use the graph to organize your reasoning and revisit the original paper when you need more context."
        ]),
    ]
    with pymupdf.open() as doc:
        page = doc.new_page(width=595, height=842)
        page.insert_text((64, 86), title, fontsize=22, fontname="hebo")
        page.insert_text((64, 112), "Tutorial example", fontsize=11, color=(0.35, 0.35, 0.35))
        y = 152
        for heading, paragraphs in sections:
            page.insert_text((64, y), heading, fontsize=14, fontname="hebo")
            y += 14
            for paragraph in paragraphs:
                height = 45
                remaining = page.insert_textbox((64, y, 531, y + height), paragraph, fontsize=11)
                if remaining < 0:
                    raise ValueError(f"Tutorial paragraph does not fit: {paragraph}")
                y += height - remaining + 12
            y += 16
        doc.set_metadata({"title": title, "author": "Zotero EvidenceGraph", "subject": "Tutorial"})
        target = OUT.with_name("researchgraph-guide-en-US.pdf")
        doc.save(target, garbage=4, deflate=True)
    with pymupdf.open(target) as doc:
        if quote not in " ".join(doc[0].get_text().split()):
            raise ValueError("Tutorial evidence quote is missing from the PDF")


if __name__ == "__main__":
    if "--en-US" in sys.argv:
        make_english()
    else:
        main(sys.argv[1] if len(sys.argv) > 1 else None)
