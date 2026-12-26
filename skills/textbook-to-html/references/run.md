# 运行与交付

下文是通用独立播放器的构建方式。YALE666 只复用提取证据和适用的本地依赖，接着按 [V2 工程流程](studio-v2.md)开发、验收并交付在线目录。

本机默认用 Codex 的 Python 和 Node 依赖。代码目录是含 SKILL.md 的文件夹，JOB 是每本书独立的、可写的本地工程。把输入文件和产物放在代码库外。每本书采用固定项目名，重做时保留已校对的版本。

## 运行环境

```sh
R="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies"
PY="$R/python/bin/python3"
export NODE_PATH="$R/node/node_modules"
BLENDER="/Applications/Blender.app/Contents/MacOS/Blender"
"$PY" -c "import pypdf,pypdfium2,PIL"
node -p "require.resolve('playwright')"
"$BLENDER" --version
```

没有上述运行时，使用 Python 3.10+ 虚拟环境安装 pypdf、pypdfium2、Pillow，示例另需 reportlab。Node 20+、playwright 和本机 Google Chrome 负责实际浏览器测试。将 NODE_PATH 指向已安装 playwright 的 node_modules 目录。Blender 仅在需要三维时使用。扫描件优先使用 macOS Vision，需要可运行的 swiftc，备选 Tesseract 与相应语言包。不要为使用技能改动系统默认 Python。

## 任务目录

| 位置 | 内容及用途 |
|---|---|
| input.json、source.json、pages/、.ingest/ | 原书指纹、参数、分章、全文、页图与缓存。仅本地。 |
| chapters/01/evidence.json | 从原页挑选本章证据。核对纸本页、脚注、图例和计算条件。 |
| chapters/01/lesson.json、art/ | 你按 [课稿格式](lesson.md) 编写的分镜与原创建模图。 |
| models/、handoff/ | 建模原生文件与授权的文稿协作记录，分开保管。 |
| coverage.json | 全书 build 自动生成的课时、幕号到原页的映射和 uncited 列表。核对每个遗漏，空白、目录和重复练习可写明理由，绝不靠虚挂页码消除提示。另存教学覆盖表，记录证据在本幕怎么用。 |
| dist/ | 全书 student.html、teacher.html 及 01-student.html 等分章单文件。学生文件不写入讲稿，离线反馈会包含答案，不能用于保密考试。 |
| qa/student/、qa/teacher/ | Chrome 四个尺寸的交互截图和 report.json。仅在验收环境使用，避免讲稿截图进入学生包。 |
| review.json、student.zip、teacher.zip | 私有复核记录与独立交付包。两个 ZIP 仅含各自版本的 HTML。 |

## 长书、恢复和小步重建

- `prepare` 可选择 `--chapter "第三章"`（可重复）、`--pages 25-48` 或 `--chapters 已核分章.json`。未指定范围时按全书处理。目录复杂时先用 [书签与扫描指南](pdf.md) 找出真实边界。
- 整本先建立一套术语、预备知识、符号、图例、模型与证据表，然后按章节独立读图和写作。每章都要有完整路径。维护本地进度表，逐章标记证据、初稿、润色、图、数值、浏览器与交付状态及其摘要。续做时对照真实文件和回执，优先重建有变化的章节。不同书或边界变化时另建工作目录。
- 同一来源、同样参数可重复执行 prepare，会复用合格页图和提取结果，保留已编写的 lesson.json。单章完成就执行 `"$PY" -B scripts/studio.py build "$JOB" --only 01`。整书一次处理过大时按卷选定连续章号分别建立 JOB，交付完整分卷目录及全书索引，说明范围。不要遗漏后续章节。
- `verify` 会先构建再依次运行两个版本的 Chrome 断网测试。修正后重跑。单独排错可用 `node scripts/qa.cjs "$JOB/dist/student.html" --out "$JOB/debug" --viewports 390x844`。不覆盖正式测试记录。
- 按 [验收指南](quality.md) 检查截图、题目、来源、单位和每个物理边界。报告仅代表实际运行的浏览器。遇到失真或误导要回源修改，讲者和学生两版一起重测。只有最新的 HTML、Chrome 报告与 review 一致才能 package。原始输出和课程文件不要直接放入网站根目录。
- 默认另存本地可重建工程。包括技能副本、讲稿、分镜、模型、原创图和制作命令，指定教师保管。原书、截图、回执和授权受限素材各自独立。仅按明确授权另做公网静态发布，先本地验收，保留上一版和回退方法，发布后通过实际域名复核缓存、证书、首屏、触屏和关键交互。

## 不用真实教材也能复跑

以下命令从技能目录执行。DEMO 指向新的本地工作位置。可给 example.py 加 `--font` 和允许嵌入的中文 TTF 路径。默认示例使用 PDF 中文 CID 字体，缺字时改为嵌入字体。

```sh
"$BLENDER" --background --factory-startup --disable-autoexec --python-exit-code 1 \
  --python scripts/blender_layers.py -- --demo pendulum --out "$DEMO/model"
"$PY" -B scripts/example.py --art "$DEMO/model" --out "$DEMO/lesson"
"$PY" -B scripts/studio.py verify "$DEMO/lesson/job"
```

这会实际生成一份四页教材，按书签读出两章，装配预写好的十幕单摆课稿和真实三维图层。检查完整方程周期约为 2.010 s，小角模型在一米处约为 2.006 s。独立核验后按 SKILL.md 记录结论并打包。
