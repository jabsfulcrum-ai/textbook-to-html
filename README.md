# Chapter Studio

把指定教材改编成能让学生动手验证的课件。仓库提供可安装的 Codex Skill、分镜工具、制作规范和验收脚本。教材、讲稿、真实课程源工程、建模资产和协作回执保存在各自的私有工作区。

> 用 $textbook-to-html 按物化上册接着做下一节，沿用当前站点的叙事、三维实验和全部交互。

## 中文终审与制作基线

[YALE666 物理化学课堂](https://yale666.cool/) 的中文终审版 `9e0a4a321c35389e` 覆盖上下册 117 节、2307 幕。参见[版本清单](skills/textbook-to-html/references/baseline.json)和[统一中文审校与科学终审](skills/textbook-to-html/references/book-review.md)。

1. 从真实目录提取学生看到的标题和正文，保留原始节号、幕号与版本。只交付获准的自撰文案。
2. Gemini 统一语言，Codex 按原书、算例、图轴和操作顺序独立复核。每条建议记录采纳、调整、另写或保留的理由。
3. 对照实际源稿、两档浏览器尺寸与最终显示。新增课程每三节集中复审，章末收尾，全册再做完整回归。分幕数随教学内容变化。

本仓库按 [MIT 许可证](LICENSE) 开源制作工具、使用说明和自制测试。公开仓库可独立运行通用播放器和测试。V2 专项检查需另有匹配的课程工程和 Chrome。线上课件、教材、模型、私人回稿和部署环境不在本仓库的授权范围内。提交问题时请用自制最小样例，勿上传原书或账户资料。

## 从验收版继续

先核线上版本与可编辑工程，按[修订基线及回归路径](skills/textbook-to-html/references/audit.md)验收。用户一次指定多节时，逐节查教材、制作、实测，再整体复阅。复核相邻章节承接、可逆推导、受控实验历史、负数数轮、锁定读数、跨幕连续性和原生机械动画。完整工程和教材保留在私有工作区。

从 V2 工程根目录运行以下检查，替换为实际本地服务地址。脚本使用该工程已有的 Playwright 和 Chrome，分镜从当前目录数据读取。遇到漏测、异常或步骤不一致时退出非零。再做正常速度操作、复算、录屏和双域验证。

~~~sh
node "$HOME/.codex/skills/textbook-to-html/scripts/audit-series.cjs" http://127.0.0.1:8322/ audit-after
node "$HOME/.codex/skills/textbook-to-html/scripts/check-previews.cjs" http://127.0.0.1:8322/ previews
node tools/audit-flows.cjs http://127.0.0.1:8322/
~~~

## 教学标准

**先想清学生要能解释什么，再决定讲多少幕。** 先记录初猜，让学生改变条件、从图和装置取得证据，逐步推理，尝试反例，最后对照初猜解释结论。连续代数操作可以在一幕内逐步回看，出现新的判断、前提或难以跨越的推理时再拆开。每课幕数和路线数按内容确定。

| 任务 | 入口 |
|---|---|
| 物理化学系列续作 | [选节、分幕与完整课堂体验](skills/textbook-to-html/references/studio.md) |
| 现有网站的新主题 | [V2 三维建模、渲染、目录、Chrome 验收与发布](skills/textbook-to-html/references/studio-v2.md) |
| 增删、合并和回看 | [按分镜生成页号和路线](skills/textbook-to-html/scripts/scene-plan.cjs) · [动态幕数核验](skills/textbook-to-html/scripts/check-studio.cjs) |
| 所有课程通用 | [Skill 入口](skills/textbook-to-html/SKILL.md) · [分幕方法与节流实例](skills/textbook-to-html/references/teaching.md) · [科学制图](skills/textbook-to-html/references/quality.md) |
| 阅读与中文协作 | [扫描版与 OCR](skills/textbook-to-html/references/pdf.md) · [Gemini 润色与回传](skills/textbook-to-html/references/gemini.md) |
| 其他课程的独立播放器 | [课稿格式](skills/textbook-to-html/references/lesson.md) · [分层建模](skills/textbook-to-html/references/blender.md) · [运行与打包](skills/textbook-to-html/references/run.md) |

## 两种交付方式

**物理化学系列**沿用最新版 YALE666 的可编辑 V2 工程，按教材顺序增加主题，默认交付在线目录与可重建的源码包。新课按分镜清单生成页数、路线、索引和回看目标。教学图用正交投影，观察窗可以拆解、回看和复位，关闭时保留教学状态。桌面和手机都支持讲稿、问答、依据、深浅主题，触屏有长按圆盘。上线依据用户授权范围执行。验收区分本地与公网、真机与模拟、开场可用与模型就绪。

**通用独立播放器**可为其他课程提供学生与讲者的离线文件。参考[单摆生成器](skills/textbook-to-html/scripts/example.py)和[语文样课](skills/textbook-to-html/references/reading.json)。Codex 负责编导、核验和交付。脚本负责提取、构建和可重复的检查。

## 安装和验证

首次安装时在仓库根目录执行以下命令。已有安装先比对自己的改动。可在新会话里直接用技能名调用。

```sh
DEST="${CODEX_HOME:-$HOME/.codex}/skills/textbook-to-html"
mkdir -p "$(dirname "$DEST")"
test ! -e "$DEST" && cp -R skills/textbook-to-html "$DEST"
```

使用 Python 3.10 以上及 Node 20 以上版本运行幕数、插页、回看和漏页检查。使用配有 `requirements.txt` 依赖的 Python 运行提取与播放器回归。V2 的 Chrome 检查在网站工程根目录执行，见上表的 V2 工程流程。

```sh
node --test tests/*.cjs
python3 -B -m unittest discover -s tests -v
```

## 课件装置相似性检查

按[装置复审指南](skills/textbook-to-html/references/rig-audit-guide.md)建立旧站基线，复测目录图、三维网格和镜像相似性。审核记录包含各课操作、机构、读数与独立画面。在制作工程根目录使用技能目录下的脚本运行，通用规则测试为 `node skills/textbook-to-html/scripts/test-instrument-similarity.mjs`（在本仓库根目录执行）。
