"""Prepare a book, compile reviewed chapter scripts, and package offline editions."""
import argparse
import base64
import hashlib
import html
import json
import math
from pathlib import Path
import re
from ingest import sha as file_sha, write as atomic_write
import sys
import subprocess
import zipfile

HOME = Path(__file__).resolve().parents[1]
ASSETS = HOME / "assets"


def sha(b):
    return hashlib.sha256(b).hexdigest()


def read(p):
    return json.loads(p.read_text(encoding="utf-8"))


def write(p, value):
    p.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    atomic_write(p, value)


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def prepare(args):
    from ingest import ingest
    root = args.out.resolve()
    spec = {k: getattr(args, k) for k in ("pages", "chapter", "ocr", "dpi", "title")}
    spec["chapters"] = read(args.chapters) if args.chapters else None
    spec["sha256"] = file_sha(args.pdf)
    run = root / "input.json"
    if run.exists():
        require(read(run) == spec, "教材、范围或解析设置已变化，请另选工作目录。")
    else:
        require(not root.exists() or not any(root.iterdir()), "请用空目录开始。")
        write(run, spec)
    raw = root / "source.json"
    previous = read(raw) if raw.exists() else None
    s = ingest(args.pdf, root, **{k: v for k, v in spec.items() if k != "sha256"})
    if previous is not None:
        def bounds(rows):
            return [(r["start"], r["end"], r["title"]) for r in rows]
        if bounds(previous["chapters"]) != bounds(s["chapters"]):
            write(raw, previous)
            raise ValueError("重扫后章节边界有变化，请在新工作目录重建并核对旧稿")
    require(s["sha256"] == spec["sha256"], "教材指纹不符")
    require(s["chapters"], "没有识别到章节，检查目录与范围。")
    for i, chapter in enumerate(s["chapters"], 1):
        folder = root / "chapters" / f"{i:02d}"
        path = folder / "lesson.json"
        pages = [p for p in s["pages"] if chapter["start"] <= p["page"] <= chapter["end"]]
        require(pages, f"第 {i} 章无来源页")
        write(folder / "evidence.json", {"chapter": chapter, "pages": pages})
        if not path.exists():
            write(path, {"chapter": f"{i:02d}", "source_sha256": s["sha256"],
                         "title": chapter["title"], "goal": "", "scenes": []})
        print(f'{i:02d}  {chapter["title"]}  p.{chapter["start"]}–{chapter["end"]}  '
              f'{len(read(path)["scenes"])} 幕  {path}')
    print("已分章。由 Codex 逐章核对原页，编写 lesson.json。需复核标记", s.get("needs_review", False))


def plain(s):
    require(isinstance(s, str) and s.strip() and not re.search(r"(?i)\bTODO\b|待填|待核|/Users/|file://", s),
            f"空白、占位或本机路径 {str(s)[:32]}")
    return s


def choices(a, n=2):
    require(isinstance(a, list) and len(a) >= n, f"至少需要 {n} 项")
    return a


def png(folder, rel):
    path = (folder / plain(rel)).resolve()
    require(path.is_relative_to(folder.resolve()) and path.is_file(), "插图须位于本章目录内")
    data = path.read_bytes()
    require(data.startswith(b"\x89PNG\r\n\x1a\n"), "只接受实际 PNG")
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")


def clean_scene(s, folder, allowed, seen, teacher):
    t = s["type"]
    require(t in ("predict", "quiz", "return", "steps", "compare", "curve", "pendulum"), "未知幕类型")
    d = {k: plain(s[k]) for k in ["id", "type", "title", "body"]}
    require(re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]*", d["id"]) and d["id"] not in seen, "幕 ID 重复或无效")
    require(all(type(p) is int and p in allowed for p in choices(s["pages"], 1)), "该幕引用页不在本章")
    d["pages"] = s["pages"]
    plain(s["notes"])
    require(type(s["seconds"]) is int and s["seconds"] > 0, "时长须为正整数秒")
    if teacher:
        d.update(notes=s["notes"], seconds=s["seconds"])
    d["qa"] = [{"q": plain(q["q"]), "a": plain(q["a"])} for q in s.get("qa", [])]
    if t in ("predict", "quiz"):
        d["options"] = [plain(o) for o in choices(s["options"])]
        require(len(set(d["options"])) == len(d["options"]), "选项重复")
    if t in ("quiz", "return"):
        ref = s["ref"]
        require(ref in seen, "回看须指向本章前序幕")
        require((seen[ref]["type"] == "predict") if t == "return" else
                seen[ref]["type"] in ("steps", "compare", "curve", "pendulum"), "回看目标类型不符")
        opts = seen[ref]["options"] if t == "return" else d["options"]
        require(type(s["correct"]) is int and 0 <= s["correct"] < len(opts), "答案索引越界")
        d.update(ref=ref, correct=s["correct"], why=plain(s["why"]))
    if t in ("steps", "compare"):
        d["steps"] = []
        for step in choices(s["steps"]):
            item = {"label": plain(step["label"]), "why": plain(step["why"])}
            if "tokens" in step:
                items = choices(step["tokens"], 1)
                require(all(isinstance(x, list) and len(x) == 2 for x in items), "数学项需 [id,显示文字]")
                item["tokens"] = [[plain(a), plain(b)] for a, b in items]
                require(len(set(a for a, _ in items)) == len(items), "同一步中项 ID 重复")
            if "image" in step:
                item.update(image=png(folder, step["image"]), alt=plain(step["alt"]))
            if t == "steps":
                require("tokens" in item, "推导步骤缺少数学项")
            d["steps"].append(item)
    if t == "pendulum":
        require(s["model"] == "pendulum-1m-10deg", "请按新模型的物理规律编写独立组件")
        d["model"] = s["model"]
        d["layers"] = [png(folder, "art/" + x + ".png") for x in ("stand", "swing", "cap")]
    if t == "curve":
        pts = choices(s["points"])
        require(all(isinstance(p, list) and len(p) == 2 and all(type(v) in (float, int) and math.isfinite(v)
                for v in p) for p in pts) and all(b[0] > a[0] for a, b in zip(pts, pts[1:])), "数值必须有限，横坐标须严格递增")
        d.update(points=pts, x=plain(s["x"]), y=plain(s["y"]), origin=plain(s["origin"]))
    return d


def compile_chapter(folder, index, src, chapter, teacher):
    path = folder / "lesson.json"
    lesson = read(path)
    require(lesson["chapter"] == index and lesson["source_sha256"] == src["sha256"], "章号或教材指纹不符")
    allowed = {p["page"] for p in src["pages"] if chapter["start"] <= p["page"] <= chapter["end"]}
    seen = {}
    scenes = choices(lesson["scenes"], 4)
    require(scenes[0]["type"] == "predict" and scenes[-1]["type"] == "return" and
            scenes[-1]["ref"] == scenes[0]["id"] and sum(s["type"] == "predict" for s in scenes) == 1 and
            sum(s["type"] == "return" for s in scenes) == 1 and any(s["type"] == "quiz" for s in scenes),
            "每章从一次预测开始，包含证据与练习，最后回到初猜")
    for s in scenes:
        try:
            d = clean_scene(s, folder, allowed, seen, teacher)
            seen[d["id"]] = d
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f'{index}/{s.get("id","?")} {exc}') from exc
    require(any(d["qa"] for d in seen.values()), "每章至少给一个可回看的问答")
    return {"chapter": index, "title": plain(lesson["title"]), "goal": plain(lesson["goal"]),
            "scenes": list(seen.values())}


def render(data):
    shell = (ASSETS / "player.html").read_text(encoding="utf-8")
    data_str = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")
    return (shell.replace("@CSS@", (ASSETS / "player.css").read_text(encoding="utf-8"))
            .replace("@JS@", (ASSETS / "player.js").read_text(encoding="utf-8"))
            .replace("@TITLE@", html.escape(data["title"]).replace("@", "&#64;"))
            .replace("@DATA@", data_str)).encode("utf-8")


def outputs(root, only=None):
    src = read(root / "source.json")
    require(src["sha256"] == read(root / "input.json")["sha256"], "教材和任务指纹不符")
    require(src["chapters"], "无可构建章节")
    result = {}
    for teacher in (False, True):
        edition = "teacher" if teacher else "student"
        chapters = []
        for i, chapter in enumerate(src["chapters"], 1):
            idx = f"{i:02d}"
            if only and idx != only:
                continue
            part = compile_chapter(root / "chapters" / idx, idx, src, chapter, teacher)
            chapters.append(part)
            result[f"{idx}-{edition}.html"] = render({"title": part["title"], "teacher": teacher, "chapters": [part]})
        require(chapters, "选择的章节不存在")
        if not only:
            result[edition + ".html"] = render({"title": plain(src["title"]), "teacher": teacher, "chapters": chapters})
    return result


def compile_book(args):
    root = args.job
    files = outputs(root, getattr(args, "only", None))
    dest = root / "dist"
    if args.cmd in ("build", "verify"):
        dest.mkdir(exist_ok=True)
        for name, content in files.items():
            (dest / name).write_bytes(content)
            print(name, len(content), sha(content)[:12], flush=True)
        if not getattr(args, "only", None):
            src = read(root / "source.json")
            rows = []
            for i, ch in enumerate(src["chapters"], 1):
                lesson = read(root / "chapters" / f"{i:02d}" / "lesson.json")
                pages = {p for s in lesson["scenes"] for p in s["pages"]}
                rows.append({"title": lesson["title"], "goal": lesson["goal"],
                             "seconds": sum(s["seconds"] for s in lesson["scenes"]),
                             "uncited": sorted(set(range(ch["start"], ch["end"] + 1)) - pages),
                             "scenes": [{k: s[k] for k in ("id","type","title","pages")} for s in lesson["scenes"]]})
            write(root / "coverage.json", {"sha256":src["sha256"], "chapters":rows, "review":src.get("review", [])})
        if args.cmd == "verify":
            for edition in ("student", "teacher"):
                subprocess.run(["node", str(HOME / "scripts" / "qa.cjs"), str(dest / (edition + ".html")),
                                "--out", str(root / "qa" / edition)], check=True)
        return
    for name, content in files.items():
        require((dest / name).read_bytes() == content, "课稿或模板已变更，请重新构建和验收")
    review = read(root / "review.json")
    for edition in ("student", "teacher"):
        qa = read(root / "qa" / edition / "report.json")
        require(qa.get("passed") is True and qa.get("offline") is True and qa.get("viewports")
                and qa["sha256"] == sha(files[edition + ".html"]), f"{edition} 版 Chrome 验收未通过或版本已过期")
    for key in ("sources", "science", "visual", "interaction", "rights", "gemini"):
        plain(review[key])
    require(review["source_index"] == file_sha(root / "source.json"), "目录或提取结果已变化，请重新核对")
    require(review["html_sha256"] == {k: sha(v) for k, v in files.items()}, "验收记录不对应本次构建")
    for edition in ("student", "teacher"):
        with zipfile.ZipFile(root / (edition + ".zip"), "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for name, data in files.items():
                if name.endswith(edition + ".html"):
                    zf.writestr(name, data)
        print(root / (edition + ".zip"))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    subs = cli.add_subparsers(required=True, dest="cmd")
    p = subs.add_parser("prepare")
    p.add_argument("pdf", type=Path)
    p.add_argument("--out", type=Path, required=True)
    pick = p.add_mutually_exclusive_group()
    pick.add_argument("--pages")
    pick.add_argument("--chapter", action="append")
    pick.add_argument("--chapters", type=Path)
    p.add_argument("--dpi", type=int, default=144)
    p.add_argument("--ocr", default="auto", choices=["auto", "vision", "tesseract", "always", "off"])
    p.add_argument("--title")
    for op in ("build", "verify", "review", "package"):
        p = subs.add_parser(op)
        p.add_argument("job", type=Path)
        if op == "build":
            p.add_argument("--only", help="只构建第几章，例如 02")
        if op == "review":
            for key in ("sources", "science", "visual", "interaction", "rights", "gemini"):
                p.add_argument("--" + key, required=True)
    args = cli.parse_args()
    if args.cmd == "prepare":
        prepare(args)
    elif args.cmd == "review":
        summary = {k: plain(v) for k, v in vars(args).items() if k not in ("cmd", "job")}
        files = outputs(args.job)
        for k, v in files.items():
            require((args.job / "dist" / k).read_bytes() == v, "输出已变化，请重新构建与测试")
        summary["source_index"] = file_sha(args.job / "source.json")
        summary["html_sha256"] = {k: sha(v) for k, v in files.items()}
        write(args.job / "review.json", summary)
        print(args.job / "review.json")
    else:
        compile_book(args)


if __name__ == "__main__":
    try:
        main()
    except (KeyError, TypeError, ValueError, OSError, subprocess.CalledProcessError) as err:
        sys.exit(f"请检查输入或工程文件 · {err}")
