#!/usr/bin/env python3
"""Ingest a local PDF into a private evidence directory. See references/pdf.md."""
import argparse
import hashlib
import itertools
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata

MODES = ('auto', 'vision', 'tesseract', 'always', 'off')
SWIFT = '''import Foundation
import Vision
do {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    let available = try request.supportedRecognitionLanguages()
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"].filter { available.contains($0) }
    let handler = VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1]), options: [:])
    try handler.perform([request])
    let rows: [[String: Any]] = (request.results ?? []).compactMap { obs in
        guard let line = obs.topCandidates(1).first else {return nil}
        let box = obs.boundingBox
        return ["text": line.string, "confidence": line.confidence,
                "box": [box.minX, 1.0 - box.maxY, box.maxX, 1.0 - box.minY]]
    }
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: rows))
} catch {
    FileHandle.standardError.write(Data(String(describing: error).utf8))
    exit(1)
}'''
CHAPTER = re.compile(r'^(?:第\s*[0-9〇零一二两三四五六七八九十百千壹贰叁肆伍陆柒捌玖拾\s]+(?:[章篇部]|[单單]元)|(?:chapter|unit)\s+(?:\d+|[ivxlcdm]+)\b)', re.I)
TOC = re.compile(r'^(?:目\s*[录錄]|(?:table of )?contents)$', re.I)
BAD = re.compile(r'[\ufffd\ue000-\uf8ff]|\(cid:\d+\)')


class IngestError(ValueError):
    """Invalid source, selection or evidence path."""


def require(ok, reason):
    if not ok:
        raise IngestError(reason)


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for part in iter(lambda: f.read(1024 * 1024), b''):
            h.update(part)
    return h.hexdigest()


def private_dir(folder):
    require(not folder.is_symlink(), '输出目录不可为符号链接。')
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(folder.is_dir(), '输出路径不是目录。')


def write(path, data):
    """Atomic private file replacement even in a shared parent directory."""
    require(not path.is_symlink(), '输出文件不可为符号链接。')
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            if isinstance(data, dict):
                f.write((json.dumps(data, ensure_ascii=False, indent=2)+'\n').encode())
            else:
                data.save(f, format='PNG')
            f.close()
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def load(path):
    require(not path.is_symlink(), '输出文件不可为符号链接。')
    return json.loads(path.read_text('utf-8-sig'))


def selection(spec, count):
    if spec is None:
        return set(range(1, count + 1))
    if not isinstance(spec, str):
        spec = ','.join(map(str, spec)) if not isinstance(spec, int) else str(spec)
    chosen = set()
    for part in re.split('[,，]', spec):
        match = re.fullmatch(r'\s*(\d+)\s*(?:[-–—]\s*(\d+))?\s*', part)
        require(match, '页段应写成 1-3,6。')
        a = int(match[1])
        b = int(match[2] or a)
        require(1 <= a <= b <= count, f'请使用 1 至 {count} 内的正序物理页。')
        chosen.update(range(a, b + 1))
    return chosen


def manual(spec, count, fingerprint):
    if isinstance(spec, (str, Path)):
        spec = load(Path(spec))
    if isinstance(spec, dict):
        require(spec.get('sha256', fingerprint) == fingerprint, '分章表属于另一份 PDF。')
        spec = spec.get('chapters')
    require(isinstance(spec, list) and spec, '请给出非空的 chapters 数组。')
    result = []
    for row in spec:
        require(isinstance(row, dict), '分章表每项应为对象。')
        title, start, end = (row.get(k) for k in ('title', 'start', 'end'))
        require(isinstance(title, str) and title.strip(), '章节标题缺失。')
        require(type(start) is int and type(end) is int and 1 <= start <= end <= count,
                '章节页段必须为有效的物理页整数。')
        require(not result or result[-1]['end'] < start, '章节重叠或未按起始页排列。')
        result.append(dict(title=title.strip(), start=start, end=end))
    return result


def key(s):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', str(s))).casefold()


def sections(starts, count, review):
    unique = {}
    for p, name in starts:
        if p in unique and unique[p] != name:
            review.append(dict(code='multiple_titles', page=p))
        if p not in unique:
            unique[p] = name
    nums = sorted(unique)
    result = []
    for p, after in zip(nums, nums[1:] + [count + 1]):
        if any(key(row['title']) == key(unique[p]) for row in result):
            review.append(dict(code='duplicate_title', page=p))
        result.append(dict(title=unique[p], start=p, end=after - 1))
    return result


def outline(reader, count, review):
    by_depth = {}

    def visit(items, depth=0):
        for item in items:
            if isinstance(item, list):
                visit(item, depth + 1)
                continue
            try:
                p = reader.get_destination_page_number(item) + 1
                name = str(item.title).strip()
                if name and 1 <= p <= count:
                    by_depth.setdefault(depth, []).append((p, name))
                else:
                    review.append(dict(code='bad_bookmark'))
            except Exception:
                review.append(dict(code='bad_bookmark'))
    try:
        visit(reader.outline)
    except Exception:
        review.append(dict(code='unreadable_outline'))
    if not by_depth:
        return [], []
    # Prefer actual chapter titles over a book/part wrapper and its subheadings.
    options = list(by_depth.values())
    rows = next((rows for rows in options if sum(bool(CHAPTER.match(t)) for _, t in rows) >= 2),
                next((rows for rows in options if len(rows) > 1), options[0]))
    if any(a[0] > b[0] for a, b in zip(rows, rows[1:])):
        review.append(dict(code='bookmark_order'))
    flat = [dict(page=p, title=t, depth=d) for d, rows_at_level in by_depth.items()
            for p, t in rows_at_level]
    return sections(rows, count, review), flat


def detect(records, count, review):
    starts, seen, toc = [], set(), []
    for r in records:
        p = r['page']
        lines = [s.strip() for s in r['text'].splitlines() if s.strip()]
        candidates = [s for s in lines[:5] if CHAPTER.match(s) and len(s) < 95]
        if any(TOC.match(s) for s in lines[:4]) or any(re.search(r'(?:\.{2,}|…|·{2,})\s*\d+$', s)
                                                     for s in candidates):
            toc.append(p)
            continue
        if len(candidates) > 1:
            review.append(dict(code='multiple_headings', page=p))
            continue
        if candidates:
            heading = candidates[0]
            if key(heading) in seen:
                review.append(dict(code='running_header', page=p))
                continue
            starts.append((p, heading))
            seen.add(key(heading))
    return sections(starts, count, review), toc


def choose(chapters, wanted):
    """An ordinal selects a row. A title must have one exact or substring match."""
    result = []
    for label in wanted if isinstance(wanted, (list, tuple)) else [wanted]:
        phrase = key(label)
        if re.fullmatch('[0-9]+', phrase):
            n = int(phrase)
            hits = chapters[n-1:n] if 1 <= n <= len(chapters) else []
        else:
            hits = [row for row in chapters if phrase == key(row['title'])]
            if not hits:
                hits = [row for row in chapters if phrase and phrase in key(row['title'])]
        require(len(hits) == 1, '章节未找到或有重名。查看 chapter-candidates.json，按序号或 --chapters 指定。')
        result.extend(hits)
    return result


def clip(rows, chosen):
    """Do not silently span omitted physical pages in a chapter citation."""
    result = []
    for row in rows:
        valid = sorted(n for n in chosen if row['start'] <= n <= row['end'])
        for _, seq in itertools.groupby(enumerate(valid), lambda pair: pair[1] - pair[0]):
            nums = [n for _, n in seq]
            result.append(dict(title=row['title'], start=nums[0], end=nums[-1]))
    return result


class LocalOCR:
    def __init__(self, work, mode):
        self.work = work
        self.binary = work / 'vision'
        self.engines = [mode] if mode in ('vision', 'tesseract') else ['vision', 'tesseract']
        self.disabled = set()

    def run(self, cmd, timeout=90):
        return subprocess.run(cmd, cwd=self.work, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              check=True, timeout=timeout).stdout.decode('utf-8')

    def vision(self, image):
        if sys.platform != 'darwin' or not shutil.which('swiftc'):
            raise FileNotFoundError
        if not self.binary.exists():
            code = self.work / 'vision.swift'
            code.write_text(SWIFT, encoding='utf-8')
            self.run(['swiftc', '-module-cache-path', self.work/'swift', code, '-o', self.binary], 180)
        lines = json.loads(self.run([self.binary, image]))
        text = '\n'.join(line['text'] for line in lines)
        return text, lines

    def tesseract(self, image):
        if not shutil.which('tesseract'):
            raise FileNotFoundError
        supported = self.run(['tesseract', '--list-langs']).splitlines()
        langs = [s for s in ['chi_sim', 'chi_tra', 'eng'] if s in supported]
        if not langs:
            raise FileNotFoundError
        return self.run(['tesseract', image, 'stdout', '-l', '+'.join(langs)]), []

    def read(self, image):
        for name in self.engines:
            if name in self.disabled:
                continue
            try:
                text, lines = getattr(self, name)(image)
                if text.strip():
                    return name, text.strip(), lines
            except (OSError, subprocess.SubprocessError, ValueError):
                self.disabled.add(name)
        return '', '', []


def summarize(text):
    line = ' '.join(text.split())
    return line[:150] + ('…' if len(line) > 150 else '')


def raster(doc, pdf, num, dpi, work):
    from PIL import Image
    page = doc[num - 1]
    try:
        longest = max(page.get_size())
        require(longest > 0, f'第 {num} 页尺寸异常。')
        scale = min(dpi / 72, 5000 / longest)
        try:
            bitmap = page.render(scale=scale)
            try:
                return bitmap.to_pil().convert('RGB')
            finally:
                bitmap.close()
        except Exception:
            if not shutil.which('pdftoppm'):
                raise
            stem = work / 'page'
            subprocess.run(['pdftoppm', '-png', '-singlefile', '-f', str(num), '-l', str(num),
                            '-scale-to', str(int(longest * scale)), pdf, stem], check=True, timeout=90,
                           stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
            with Image.open(stem.with_suffix('.png')) as image:
                return image.convert('RGB')
    finally:
        page.close()


def extract(reader, doc, pdf, folder, ocr, mode, dpi, num, refresh):
    name = f'{num:04d}'
    png = folder / 'pages' / (name + '.png')
    checkpoint = folder / '.ingest' / (name + '.json')
    config = {'schema': 1, 'dpi': dpi, 'ocr': mode, 'page': num}
    if not refresh and checkpoint.is_file() and png.is_file() and not png.is_symlink():
        try:
            obj = load(checkpoint)
            cached = obj['record']
            if (obj['config'] == config and cached['image_sha256'] == sha(png)
                    and 'ocr_unavailable_or_empty' not in cached['issues']):
                return cached
        except (KeyError, ValueError, OSError, TypeError):
            pass
    issues = []
    image = raster(doc, pdf, num, dpi, ocr.work)
    write(png, image)
    size = image.size
    ink = sum(image.convert('L').histogram()[:245])
    image.close()
    try:
        page = reader.pages[num - 1]
        native = (page.extract_text() or '').replace('\0', '\ufffd').strip()
    except Exception:
        issues.append('text_layer_failed')
        native = ''
    try:
        has_picture = bool(len(page.images))
    except Exception:
        has_picture = False
    if BAD.search(native):
        issues.append('suspect_encoding')
    blank = ink < 5 and not native
    if blank:
        issues.append('blank')
    if ink < 5 and native:
        issues.append('text_without_visible_ink')
    text, method, lines = native, 'native' if native else 'none', []
    sparse = len(re.sub(r'\s', '', native)) < 55 and has_picture
    if not blank and (not native or sparse or BAD.search(native) or mode == 'always'):
        if mode == 'off':
            issues.append('ocr_disabled')
        else:
            engine, candidate, lines = ocr.read(png)
            if candidate:
                issues.append('verify_ocr')
                if lines and any(row['confidence'] < .65 for row in lines):
                    issues.append('low_confidence')
                text, method = candidate, engine
            else:
                issues.append('ocr_unavailable_or_empty')
    record = dict(page=num, text=text, summary=summarize(text), method=method,
                  image='pages/' + png.name, image_sha256=sha(png), pixels=list(size),
                  issues=issues, blank=blank, text_sha256=hashlib.sha256(text.encode()).hexdigest())
    if lines:
        record['lines'] = lines
    if native and native != text:
        record['native_text'] = native
    write(checkpoint, dict(config=config, record=record))
    return record


def ingest(pdf, out, *, pages=None, chapter=None, chapters=None, ocr='auto',
           dpi=144, title=None, refresh=False):
    """Return and save a local evidence index. Physical page numbers start at 1."""
    import pypdfium2 as pdfium
    from pypdf import PdfReader

    require(ocr in MODES, '不支持的 OCR 模式。')
    require(type(dpi) is int and 72 <= dpi <= 400, 'DPI 应为 72 至 400。')
    path = Path(pdf).expanduser().resolve()
    require(path.is_file(), '请指定本地 PDF。')
    with path.open('rb') as f:
        require(b'%PDF-' in f.read(1024), '输入不是 PDF。')
    folder = Path(out).expanduser().absolute()
    require(not {'public', 'dist', 'release'}.intersection(p.lower() for p in folder.resolve().parts),
            '页图与原文须保存在独立的非公开工作目录。')
    fingerprint = sha(path)
    private_dir(folder)
    private_dir(folder / '.ingest')
    identity = folder / '.ingest' / 'identity.json'
    if identity.exists():
        require(load(identity).get('sha256') == fingerprint, '输出目录已绑定另一份 PDF，请另选目录。')
    else:
        require(not any((folder / key).exists() for key in ['source.json', 'chapter-candidates.json', 'pages']),
                '目录已有未标识的结果，请另选空目录。')
        write(identity, dict(sha256=fingerprint))
    private_dir(folder / 'pages')
    review = []
    with path.open('rb') as stream:
        reader = PdfReader(stream, strict=False)
        require(not reader.is_encrypted, '请提供已获授权的无密码 PDF。')
        count = len(reader.pages)
        require(count, 'PDF 没有页面。')
        try:
            book_title = str(reader.metadata.title or '').strip()
        except Exception:
            book_title = ''
        if book_title.casefold() in ('untitled', 'anonymous', 'none'):
            book_title = ''
        doc_title = str(title or book_title or '未题名教材')
        selected = selection(pages, count)
        if chapters is not None:
            rows, bookmarks, source = manual(chapters, count, fingerprint), [], 'manual'
            selected = {n for n in selected if any(c['start'] <= n <= c['end'] for c in rows)}
            require(selected, '分章表和页范围没有交集。')
        else:
            rows, bookmarks = outline(reader, count, review)
            source = 'outline' if rows else 'headings'
        candidate_file = folder / 'chapter-candidates.json'

        def apply_chapter(rows, selected):
            write(candidate_file, dict(sha256=fingerprint, chapters=rows, bookmarks=bookmarks))
            match = choose(rows, chapter)
            chosen = {n for n in selected if any(c['start'] <= n <= c['end'] for c in match)}
            require(chosen, '所选章和页范围没有交集。')
            return chosen

        if chapter is not None and rows:
            selected = apply_chapter(rows, selected)
        records = []
        doc = pdfium.PdfDocument(path)
        try:
            require(len(doc) == count, '两个 PDF 读取器报告的总页数不同，需检查原文件。')
            with tempfile.TemporaryDirectory(dir=folder / '.ingest') as tmp:
                engine = LocalOCR(Path(tmp), ocr)
                for num in sorted(selected):
                    try:
                        records.append(extract(reader, doc, path, folder, engine, ocr, dpi, num, refresh))
                    except Exception as exc:
                        raise IngestError(f'第 {num} 页处理失败（{type(exc).__name__}）。可重试或另选页段。') from exc
        finally:
            doc.close()
        toc = []
        if not rows:
            rows, toc = detect(records, count, review)
            review.append(dict(code='no_outline', toc_pages=toc))
            if not rows:
                source = 'provisional'
                review.append(dict(code='chapter_map_needed'))
            if chapter is not None:
                selected = apply_chapter(rows, selected)
                records = [r for r in records if r['page'] in selected]
        for r in records:
            review.extend(dict(code=issue, page=r['page']) for issue in r['issues'])
        groups = clip(rows, selected)
        missing = selected - {i for row in groups for i in range(row['start'], row['end'] + 1)}
        if missing:
            review.append(dict(code='unassigned_pages', pages=sorted(missing)))
            if not groups:
                source = 'provisional'
                groups = clip([dict(title='待分章', start=1, end=count)], missing)
        for row in groups:
            row['summary'] = summarize(' '.join(
                r['summary'] for r in records if row['start'] <= r['page'] <= row['end']))
        result = dict(sha256=fingerprint, title=doc_title, page_count=count,
                      pages=records, chapters=groups, chapter_source=source,
                      summary_mode='extractive', bookmarks=bookmarks,
                      needs_review=bool(review), review=review)
    require(sha(path) == fingerprint, '读取期间原文件已改变，请换用新目录重新提取。')
    write(folder / 'source.json', result)
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('pdf', help='本地 PDF 文件')
    cli.add_argument('--out', required=True, help='本机专用私有目录')
    cli.add_argument('--pages', help='物理页，可写 1-4,8')
    cli.add_argument('--chapter', action='append', help='章节序号、完整标题或唯一片段，可重复指定')
    cli.add_argument('--chapters', help='经过核对的物理页分章 JSON')
    cli.add_argument('--ocr', choices=MODES, default='auto')
    cli.add_argument('--dpi', type=int, default=144)
    cli.add_argument('--title', help='覆盖 PDF 元数据标题')
    cli.add_argument('--refresh', action='store_true', help='跳过所选页的检查点')
    args = cli.parse_args()
    try:
        data = ingest(**vars(args))
    except ModuleNotFoundError:
        cli.exit(2, '需要 pypdf、pypdfium2 和 Pillow。可使用 Codex 内置 Python。\n')
    except IngestError as exc:
        cli.exit(2, f'{exc}\n')
    except Exception as exc:
        cli.exit(2, f'读取失败（{type(exc).__name__}）。请核对本地 PDF、分章 JSON 和输出目录。\n')
    print(json.dumps(dict(file='source.json', sha256=data['sha256'], pages=len(data['pages']),
                          chapters=len(data['chapters']), needs_review=data['needs_review'],
                          issues=len(data['review'])), ensure_ascii=False))


if __name__ == '__main__':
    main()
