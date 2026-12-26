# YALE666 V2 工程、验收与发布

从[中文终审基线](baseline.json) `9e0a4a321c35389e` 或后续验收通过的完整工程接续。先读[中文统一审校和实测](book-review.md)与[回归标准](audit.md)。每节按内容分幕，核源、独立验算并试主交互。默认每三节集中复审一次，章末收尾和发布，全册统一审阅及全量回归。复用当前构建已通过的证据。

## 选择正确的母版

优先查正式回执对应的 `YALE666-CN` 或后续完整工程，以 [baseline.json](baseline.json) 的版本和摘要定位。读 `README.md`、`docs/INTEGRATION.md`、`ACCEPTANCE.md` 和可用的 `DEPLOYMENT.md`，用 `release/static-manifest.json`、正式站的资源摘要与实际目录确定版本。完整工程应含 `src/`、`runtime/`、`model/`、`assets/`、`tools/build.mjs` 和锁文件。只有静态包时先找匹配的私有源码包。旧单节工程可以查教材证据和原始算例。

另建开发副本，保留可回退版本。修改 `src/<主题键>/{title.txt,template.html,styles.css,lesson.js}` 及共用运行时代码。目录源是 `src/directory/`。`catalog/` 是旧参考，`original/` 是构建输入，`dist/` 是生成物。常规续作不要用 `tools/extract.py` 覆盖已编辑的源文件。V1 的 `build.py` 和单文件打包程序不适用于这里。

## 让幕数随内容变化

§2.11、§2.12、§3.1 三节旧课各 21 幕，按旧课实际字段单独检查。其余课程读取 src/publications.json 及对应 plan.json。新课使用一个有序分镜清单。每幕用稳定 ID，插页、并页或移动时保留语义对应关系。幕内公式步骤、实验状态、镜头节点和教学幕分别计数。路线按内容分组，可不设分支。**不要先填一个期望的总数。**

1. 在独立开发副本的 `src/<主题键>/plan.json` 编写导航清单，顶层 `topic` 为字符串节号，`scenes` 是授课顺序的数组。每项有 `id`、`title`，可选 `route` 为路线 ID，`review` 为要回看的幕 ID。原页、教师私稿和润色材料另放在工程包之外。公开导航仅用必要字段，避免将整份稿件内联。
2. 当前系列已具备构建入口，先复用现有注册表，避免重复接入。仅从旧版迁移时，将技能的 [scene-plan.cjs](../scripts/scene-plan.cjs) 拷入新工程 `tools/`，用同一清单生成导航和目录。在 `tools/build.mjs` 中使用下面的接法。`key` 是本次新增的源码目录名，`raw` 和 `html` 沿用构建脚本的读入结果。

```js
import sceneTools from './scene-plan.cjs'
const {makePlan, fillCounts} = sceneTools
const plan = makePlan(JSON.parse(read('src/' + key + '/plan.json')))
// 在主题循环内，读取 lesson 和 html 后、生成最终脚本前执行
if (kind === key) lesson = 'const PLAN=' + JSON.stringify(plan) + ';\n' + lesson
if (kind === 'directory') html = fillCounts(html, [plan])
```

新入口使用 `<span>{{count:3.2}} 幕</span>` 这样的占位符，节号换为实际值。多节新增就向 `fillCounts` 传入全部新计划。`PLAN.total` 由真实列表长度得出，`PLAN.pages` 给出每幕 ID、标题、从 1 起的页号和回看目标页号（未指定时为 `null`），`PLAN.routes` 给出每条路线的页号列表。生成的 `PLAN` 在外层脚本内可见，保留既有主题原逻辑。

3. 在新主题内部以 `PLAN.pages[S.p-1].id` 分派内容、实验、备注、问答和场景。显示用页号，内部关联用 ID。补全清单内每个 ID 的真实内容，核对缺项与悬空引用。记录路线完成状态时按路线 ID 存储，按每条路线实际首末页返回。不要在正文外另维护一组固定的末页、切分点或页数。
4. 检查模板继承的 `p===21`、`st(21)`、`go:21`、`seq(21)`、`/ 21`、章节边界数组和 CSS 固定网格。将**分页用途**改为动态总数、路线或角色 ID。同步目录、索引、页脚、HUD、圆盘文字和 aria-label、进度条、跳页上限、讲稿、复习跳转、末幕揭晓及重置。保留物理常数、图形坐标和历史课件的真实编号。长索引支持滚动或分组，不能裁掉末项。

## 三维建模与机械动画

- 先校准原教学图的 viewBox、投影中心、比例、运动边界、轴线与热区。定量图沿用正交投影。装置介绍和拆解可切产品透视。镜头保持视线中心和尺度连续，拆卸、停靠、复位、启动错开。关键结构显露后短暂停留。让学生看清“哪一件动、约束在哪里、为什么会出现这个读数”。
- 用本机 Blender 的 `model/build.py`、`model/glb.py` 或同等建模脚本创建原创硬表面装置，保留分件、真实厚度、倒角、遮挡、装配间隙、轴心、灯光、相机、原生动画和 `.blend`。相连部件由同一几何约束驱动。按刚体设置 `part`，导出轴为 (X, Z, −Y)，量化缩放留在子网格。沿用 `assets/maps/alloys.json` 材质键、非颜色粗糙度、工作室 HDR 和 Cycles 对照渲染，保留机械细节和明暗分离。活动盖不烘入永久遮蔽。
- 接入新模型后在开发副本运行 `sh tools/models.sh 模型键`，该脚本调用 Blender 和 `tools/pack.mjs` 做 Meshopt 压缩。先建立 `artifacts/logs`，手工模型另存再重建。更新 `model/verify.py` 与 `tools/constraints.mjs`，分别验证原生帧和解码后的轴心、接触、贯穿、干涉、行程及极限值。同一课多个场景可复用装置。跨课可共享标准件、材质、照明和视觉语言，每节需有由教学状态驱动的专属工作机构。先画出作用路径，再定分件和镜头。建模前留存前一版全站清单，出图后执行[全目录预览、解码网格和镜像复核](rig-audit-guide.md)。
- `window.__studio` 提供教学状态，`studio-ready` 通知接入。沿用 `runtime/system.js` 的渲染器和材质，`runtime/traces.js` 的示踪，`runtime/lab.js` 的观察窗。渲染只读 `c.S/c.step/c.playing`。由 `c.time` 确定姿态和视角，`c.clock` 单独采样示踪。机械和教学过程可有不同时标。检查直接定位与前进后回退的结果相同。说明粒子颜色、速度、密度和亮度的含义，示意轨迹不能当作实测场值。
- 在 `runtime/registry.js` 的 `scenes/primary/pick` 和 `runtime/main.js` 的 `route` 注册场景，按幕 ID 选择挂载点。保留原 SVG 标注与拖点，热区上方的画布不拦截操作。三维失败时自动恢复 PNG 或线图。首屏静态 WebP，悬停或聚焦才加载预览，每页复用画布，离开时释放 GPU 资源，低性能设备降低分辨率。

## 目录、构建与核验

- 根页为目录，深链用 `?topic=节号`。同步 `tools/build.mjs` 主题列表、路由和封面映射。旧构建从 `original/assets/load.*.js` 替换已有键，新增键须显式写入生成的 routes，单用字符串替换会漏新课。新脚本不满足旧闭包结构时显式接入状态接口，防止重复注入。重排目录的固定列、行及键盘导航。更新 `tools/release.py` 中模型数量、原生工程名和打包清单，以真实资源清单为准。
- 用锁文件安装依赖。`npm run build` 后用 `npm start` 运行本地 HTTP。V2 默认端口 8322，8321 提供旧对照版。先确认端口对应本次构建。以下命令在工程根目录执行，`SKILL` 指向当前技能目录，`KEY` 为新增主题的目录名。先用旧版同一检查生成基准 JSON，复测时可加 `--previous 旧报告.json` 核对旧入口。既有章节没有计划文件时省略 `--plan`，新增主题每节传一次。
- 先扩展 `tools/test-v2.cjs` 和专项测试的主题、页数、场景和交互断言，再运行 `npm test`。从计划读取每课总数，保留旧课对应的具体物理案例。检查 `tools/routes.cjs`、`tools/wheel-test.cjs`、`tools/physics.cjs`、录屏、报告生成器和发布复测脚本中的旧节号、幕号、默认端口及写死的断言。切勿把上一课专属物理用例直接应用于新增章节。

```sh
node tools/physics.cjs
node tools/constraints.mjs
node "$SKILL/scripts/audit-series.cjs" http://127.0.0.1:8322/ audit-after
node "$SKILL/scripts/check-previews.cjs" http://127.0.0.1:8322/ previews
node tools/audit-flows.cjs http://127.0.0.1:8322/
npm test
node "$SKILL/scripts/check-studio.cjs" --plan "src/$KEY/plan.json" --report artifacts/logs/acceptance.json
node tools/routes.cjs http://127.0.0.1:8322/ routes-v2
JT_PORT=8322 node tools/wheel-test.cjs wheel-v2
node tools/performance.cjs
node tools/record.cjs
python3 -B tools/review.py
python3 -B tools/release.py
```

- [导航复测](../scripts/check-studio.cjs)在 Chrome 用 PNG 路径逐幕检查目录、索引、首末键、边界、页脚、进度和模拟触屏圆盘。`--report` 另查已有三维报告的逐幕覆盖。总量为各节实际幕数之和乘以视口数。每次构建重新跑真实三维测试并看图，不能复用过期报告。四个视口为 1280×720、1440×900、1920×1080 和 390×844，另测横屏触控。区分真机、模拟和减少动态效果。触屏抽测先等字体和版面稳定，再选离交互控件边缘至少 24 个 CSS 像素的非控件落点。若长按失败，查实际 pointerdown 的目标。Chrome 可能把手指落点交给邻近按钮，单靠 elementFromPoint 会误判。另在按钮、拖动区、滑杆实测排除行为。复核触控排除、首末页、转屏、长标题、分式、来源图与弹窗边界，尤其是稳流课的截面画布。
- 逐个测试观察窗的停靠、播放、暂停、逆向定位、拖转、缩放及返回原状态，检查主动 PNG 和模型请求失败。专项测试要实际选错一项，点击回看，断言抵达计划指向的证据幕，再点返回，比对原题、初猜、已选答案、读数和揭晓步骤。删、并、插入一幕后重跑，不能只验证跳转数字。独立测帧率、P95 帧间隔、冷启动与模型就绪时间，分开录制连续操作。桌面以 60 fps、移动端以 30 fps 以上为目标，注明实际设备与未测条件。对比同构图截图，复核深浅两套视觉。

## 上线和回滚

1. 全册或跨节文字修订先按[改文回归](book-review.md)比较源码、全部三维资产和真实界面。模型、材质、相机与渲染逻辑完全一致时，复用同版资产的相似性与机械复核证据，重验实际预览。涉及装置改动时在新构建上运行装置相似性审核与人工记录验证。新高风险、漏项、重复证据、旧资源未变化或审核证据过期均须修复并复测。将 report.json、对照图、review.json 与实测画面留在私有工程。只部署静态包，核对 SHA-256、带指纹的文件名、引用、字体与许可。保留私有源码、可编辑原生工程、复建脚本和验收证据。教材、工作单、环境配置、凭据和测试材料不进入公开目录。解压私有工程复建核对。
2. 按用户授权选择预览或正式发布。正式发布沿用现有站点工具，核对前一版本，先校验后切换，保留原目录和回滚方式。检查安装器支持 CSS、GLB、WebP、HDR 和依赖许可。不要直接照抄历史机器命令。
3. 逐域验证 HTTP 升 HTTPS、证书、首页、全部资源类型和摘要、404、目录和深链。看实际 GET 的 Content-Encoding 与 Vary，解压模型核对原始字节。首页重新验证缓存，内容指纹资产长期缓存。弱网分开观察封面可操作、模型就绪和失败回退，不能把封面可见当成三维验收。记录实际时间和异常。
4. 使用匹配工程的 `deploy/` 脚本前核对域名、包名和实测范围，旧脚本可能固定四个模型或三节。发布前后分别做 Chrome 实测，明确报告本地与公网各自覆盖范围。更新项目接入文档和发布记录。复用规则变化时同步技能源、本机安装和工作流库。开源仅含复用规范、工具、自制样例与测试。课本、回稿、历史身份信息、真实课程工程和部署资料单独私有保存。
