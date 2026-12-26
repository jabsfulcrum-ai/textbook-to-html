"""Build a miniature original textbook + two deliberately authored chapters as a regression fixture."""
import argparse
import math
from pathlib import Path
import shutil
import subprocess
import sys
from studio import read, write

TEXT = [
    ("第一章　一次往返", "经过同一点，算回来了吗？", [
        "一根轻而不可伸长的细线，一端固定，另一端系着小球。",
        "把小球看作质点。摆长从悬点量到球心，取一米。忽略阻力。",
        "用向右偏转的角度作正方向，最大偏角为十度。",
        "从摆球向右经过最低点开始计时。半个周期后，它从右向左",
        "经过同一点。再过半个周期，它才再次向右经过这里。"]),
    (None, "位置和速度一起复原", [
        "摆球只受重力和绳的拉力。拉力沿绳，重力的切向分量使",
        "摆角回到零附近。摆角通过零时，速率最大。",
        "以弧度计角度，角加速度等于负的重力加速度除以摆长，",
        "再乘摆角的正弦。重力加速度取 9.80665 m/s²。",
        "沿这条运动方程计算，首次向右回到最低点约需 2.010 秒。"]),
    ("第二章　改变摆长", "让时间加倍", [
        "同一地点，同样的小摆角，把摆长从四分之一米改成一米。",
        "用摆角本身近似它的正弦，运动方程成为简谐振动方程。",
        "角频率的平方等于重力加速度除以摆长。周期等于圆周率",
        "的两倍除以角频率。因此摆长变成四倍，周期变成两倍。",
        "摆长固定时，理想点质量的大小不改变周期。"]),
    (None, "近似和实测怎样区分？", [
        "取重力加速度 9.80665 m/s²。下面的数值用小角公式算出，",
        "不是实测值。依次把摆长取为 0.25、0.50、0.75、1.00 米，",
        "周期约为 1.003、1.419、1.738、2.006 秒。",
        "小角近似忽略了振幅对周期的影响。十度振幅时，完整方程",
        "给出的周期比这一近似略长。做比较时要说明用的是哪个模型。"])
]


def book(path, font):
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfbase.ttfonts import TTFont
    family = "Reader" if font else "STSong-Light"
    pdfmetrics.registerFont(TTFont(family, str(font)) if font else UnicodeCIDFont(family))
    c = Canvas(str(path), pagesize=(595, 700), invariant=True)
    c.setTitle("单摆小实验")
    for i, (name, title, lines) in enumerate(TEXT, 1):
        if name:
            c.bookmarkPage(str(i))
            c.addOutlineEntry(name, str(i))
            chapter = name
        c.setFont(family, 13)
        c.drawString(52, 635, chapter)
        c.drawRightString(542, 635, f"单摆小实验    /    0{i}")
        c.line(52, 618, 542, 618)
        c.setFont(family, 26)
        c.drawString(52, 557, title)
        c.setFont(family, 15)
        for k, line in enumerate(lines):
            c.drawString(52, 490 - 33 * k, line)
        c.setFont(family, 12)
        c.drawString(52, 60, "原创教学样页     /     CHAPTER  STUDIO")
        c.setLineWidth(1.3)
        if i <= 2:
            for sign in [-1, 0, 1]:
                c.setStrokeGray(0 if sign == 0 else .67)
                a = math.radians(sign * 10)
                x, y = 297 + 180 * math.sin(a), 294 - 180 * math.cos(a)
                c.line(297, 294, x, y)
                c.circle(x, y, 11)
            c.setStrokeGray(0)
            c.line(268, 294, 326, 294)
            c.drawString(348, 192, "摆长 1 m")
        else:
            c.setFont("Times-Roman", 19)
            c.drawCentredString(297, 208, "T(L) / T(1 m)  =  sqrt( L / 1 m )")
        c.showPage()
    c.save()


def make(i, typ, title, body, pages, notes, **kwargs):
    return dict(id=f"s{i}", type=typ, title=title, body=body, pages=pages,
                notes=notes, seconds=kwargs.pop("seconds", 50), **kwargs)


def scripts():
    turn = [
        make(1, "predict", "回到原处，就算一圈吗？", "摆球向右经过最低点。下次再经过这里时，已经走完一个周期了吗？",
             [1], "先别演示。请学生用手势指出下一次经过时的方向。", options=["算，位置已经相同", "还差半个周期", "取决于球有多重"]),
        make(2, "pendulum", "盯住两个橙点", "按下播放。再拖动时间条，找出两点竖直对齐的三个时刻。每次摆球正往哪边走？",
             [1, 2], "支点和球心竖直对齐时，停一下。用时间条略微前后拨动，确认速度方向。球体放大以便观察。", seconds=90,
             model="pendulum-1m-10deg", qa=[{"q": "为什么最低点的速度不为零？", "a": "这时切向加速度为零，先前下降积累的速度仍在，速率恰好最大。"}]),
        make(3, "compare", "把方向也记下来", "在相同的位置拍下三张照片。只看位置分不清先后，再补一支速度箭头。",
             [1, 2], "逐次盖住时间。反问只测位置会把周期少算多少。", steps=[
                 {"label": label, "tokens": [["angle", "θ = 0"], ["v", arrow]], "why": why}
                 for label, arrow, why in [("计时起点", "v →", "摆球向右通过，开始计时。"),
                                           ("半个周期", "← v", "位置相同，速度反向。"),
                                           ("一个周期", "v →", "首次同时恢复起点的位置和速度。")]]),
        make(4, "quiz", "光电门响了几次？", "摆球每过最低点就响一次。把计时起点那一声也算上，哪一声标志着一整周期？",
             [1], "若选第二声，请学生回看箭头，辨认来回的区别。", options=["第二声", "第三声", "第四声"],
             correct=1, ref="s3", why="相邻两声只隔半个周期。第一声到第三声才隔一整周期。"),
        make(5, "return", "回到同一种运动状态", "位置只说了故事的一半。重看开场的选择，你会补上哪个条件？",
             [1, 2], "让学生用自己的话给出定义，再问改变摆长会怎样。", ref="s1", correct=1,
             why="第二次经过最低点时速度反向。要等到第三次经过，摆球才再次向右运动。")
    ]
    length = [
        make(1, "predict", "摆长变四倍，时间呢？", "同一地点，让两只摆从相同的小角度静止释放。摆长分别为 0.25 m 和 1 m。",
             [3], "确认计时对象仍是一次完整往返，再记录猜测。", options=["周期不变", "周期变为两倍", "周期变为四倍"]),
        make(2, "steps", "从回复力到周期", "沿切线看重力的分量。用弧度表示小摆角，每一步只改一个关系。",
             [3, 4], "从切向加速度 Lθ″ 讲起，说清小角近似的作用。做一次秒的量纲检查。", seconds=110,
             steps=[{"label":"切向运动","tokens":[["lhs","θ″"],["eq","="],["coef","−(g/L)"],["theta","sin θ"]],"why":"绳的拉力沿径向。切向的重力分量总让小球朝最低点加速。"},
                    {"label":"小角近似","tokens":[["lhs","θ″"],["eq","≈"],["coef","−(g/L)"],["theta","θ"]],"why":"当 |θ| 很小时，用 θ 近似 sin θ。θ 必须用弧度表示。"},
                    {"label":"读出频率","tokens":[["omega","ω²"],["eq","="],["coef","g/L"]],"why":"和线性模型 θ″ = −ω²θ 对照，读出角频率的平方。"},
                    {"label":"求周期","tokens":[["T","T"],["eq","="],["period","2π/ω"],["eq2","="],["coef","2π√(L/g)"]],"why":"在小角模型中，一次往返对应相位增加 2π。摆长在根号里面。"}],
             qa=[{"q":"质量去哪儿了？","a":"切向方程 mLθ″ = −mg sin θ 两边都含质量 m，约去后角加速度与质量无关。"}]),
        make(3, "curve", "沿着四个读数走一遍", "从最短的摆拖到最长的摆。比较两端的周期，再看中间两点是否等距上升。",
             [3, 4], "从图上读近似值，再用公式验证比例。对照第一章 10° 的完整方程数值解。", x="摆长 L / m", y="周期 T / s",
             points=[[v,round(math.tau*math.sqrt(v/9.80665),3)] for v in [.25,.5,.75,1]],
             origin="小角模型计算值，g = 9.80665 m/s²。只显示四个取样点。",
             qa=[{"q":"一米摆的读数为什么比上章短？","a":"这里忽略了振幅修正。上章保留了 sin θ，振幅 10° 时算得约 2.010 s。"}]),
        make(4, "quiz", "换一颗更重的球呢？", "保持摆长、初始角度和当地重力加速度不变。小球仍当作质点，忽略阻力。",
             [3], "让学生指出质量在方程里消去的位置。", options=["摆得更慢", "摆得更快", "周期相同"],
             correct=2, ref="s2", why="质量同时出现在重力和惯性项中，约去后方程没有质量。"),
        make(5, "return", "时间跟着平方根走", "把最初的两只摆放在一起。说出周期之比，再说出比较时保持了哪些条件。",
             [3, 4], "用改变重力加速度作为迁移题，提醒同学先检查模型条件。", ref="s1", correct=1,
             why="同一地点用小角模型计算，周期之比为 √(1 / 0.25) = 2。")
    ]
    return turn, length


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--art", type=Path, required=True)
    p.add_argument("--font", type=Path)
    args = p.parse_args()
    root = args.out
    root.mkdir(exist_ok=True, parents=True)
    if any(root.iterdir()):
        raise SystemExit("示例需要一个新的空目录")
    pdf = root / "book.pdf"
    book(pdf, args.font)
    cli = [sys.executable, str(Path(__file__).with_name("studio.py"))]
    job = root / "job"
    subprocess.run(cli+["prepare",str(pdf),"--out",str(job),"--title","单摆小实验"],check=True)
    src = read(job / "source.json")
    if [(c["start"],c["end"]) for c in src["chapters"]] != [(1,2),(3,4)]:
        raise SystemExit("未能按示例书签分成两章")
    for i, (scenes, goal) in enumerate(zip(scripts(),["用位置和方向判断一次完整振动。","用小角近似预测摆长改变后的周期。"]), 1):
        folder = job / "chapters" / f"{i:02d}"
        path = folder / "lesson.json"
        doc = read(path)
        doc.update(goal=goal, scenes=scenes)
        write(path, doc)
        if i == 1:
            (folder/"art").mkdir()
            for name in ["stand.png","swing.png","cap.png"]:
                shutil.copyfile(args.art/name, folder/"art"/name)
    subprocess.run(cli+["build",str(job)],check=True)


if __name__ == "__main__":
    main()
