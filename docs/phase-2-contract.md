# 栖思第二阶段公共契约 v1

冻结基线 `e543086`。本页仅约定接口和验收样例，宿主实现待接入。沿用 `window.__qisiHostV2`，文档、样式、分区各有自己的版本、队列、保护锁、回执和写前备份。库 ID 来自已核对的宿主。三者不可互相冒充写入成功。

## C · 轻分区与查找

- `await host.sections.read()` 返回 `{libraryId,version,state}`。空库和旧库返回空分区，不自动创建分区。版本是不可推算的字符串。
- `await host.sections.commit({libraryId,opId,baseVersion,action})` 每次只提交一条意图。四种合法操作见样例。名称去首尾空白，按 NFC 和小写比较，空名、同名、重复 ID、失效图或分区拒绝。ID 沿用 RC4 安全标识规则。每图至多一处，移出时删除归属键。移除分区只移除该分区及其归属键。
- `host.sections.subscribe(({version})=>refresh())` 返回取消订阅函数。订阅、重连、切回窗口后自动读最新状态。通知不含编辑。无宿主或分区故障时仍能看全部图、检索和画图。
- 分区与样式提交结果沿用 RC4。成功为 `{status:'applied'|'duplicate'|'unchanged',libraryId,opId,version}`，无变化不推进版本。冲突为 `{status:'conflict',version}`，拒绝为 `{status:'rejected',code,message}`。丢回包只重送完全相同的请求。重复编号换内容拒绝。版本冲突重读，目标或原归属变化不得自动覆盖。提交后以最新读回为准。
- 分区只存于按 libraryId 隔离的元数据。不得写入 map、图路径、更新时间、排序、内容模板或单图导出。移除不是删图操作。未指定分区的新图直接创建，主动归类须等图落盘。当前分区、查询、选中和视角只属窗口。
- 保留“我的导图”、快捷键、主画布和顶栏。最近按内容 updatedAt。全库搜索覆盖图名、节点标题和备注，命中带 mapId 和 nodeId。临时定位不得持久修改折叠。七图归类、改名、移出、移除后文件字节、数量和相同查询的命中集合一致。

## D · 三类模板与层级

- `host.styles` 保持 RC4 的 read、subscribe、commit 形状。提交用 state 代替 action。样式 state 升为 schemaVersion 2，保留 items、defaultId、sources、defaultCandidates、defaultResolved。旧项按 kind=theme 读取，保留来源指纹、既有 ID 和冲突选择。不得截断、重置或复活已删项。
- theme 含 id、name、kind、layout、appearance、可选 levelStyles。levels 仅含 id、name、kind、levelStyles。内容模板仍走 library.templates 和 ZReuse.instantiate，只有主动选用才复制内容，生成新 ID，不叠加空白图默认。
- `await window.QisiStyleDefaults.forNewMap()` 返回 null 或独立副本 `{layout,appearance,levelStyles?}`。C 仅在空白新建复制这三个字段。首次保存不设默认，主动设默认才生效。defaultId 仅指向 theme 或为 null。独立层级规则可随主题保存。删除默认回到内置值。应用整图主题一次可撤销，仅替换主题及所含层级（缺省则清除旧层级），保留正文和手工格式，不改默认。应用 levels 仅替换层级。旧默认分歧仍允许略过，决定跨端只做一次。
- D 提供无 DOM 的 `v2/level-styles-core.js`，浏览器全局 `QisiLevelStyles` 和 CommonJS 同名方法 `resolveNodeStyle(map,node,depth,context={})`。返回新对象，只含下列节点样式字段，不改输入。B 在布局、画布、预览、富文本、导出接入同一解析结果。context 可带 inheritedFontFamily，供既有祖先字体回退。
- 层级用真实树深，每个独立根为 root，1 为 first，≥2 为 deeper。逐属性优先级为选区 textRuns、节点显式值、位置规则、原有继承与全图外观、内置值。仅缺省或已有 auto 表示继承，显式 false 和 400 必须保留。移动后重算，不写回计算值。无规则的旧图维持 RC4 结果。
- 层级和解析结果白名单为 fontFamily、fontSize、fontWeight、fontItalic、fontUnderline、textColor、fillColor、borderColor、shape。沿用既有合法值，规则中的“继承”省略该键。不得附加正文、节点 ID、备注、附件或分区。

## B · 共享格式与交接顺序

1. B 独占 local/、src/core.js、src/reuse.js 的格式、公共渲染接线、版本、构建和打包。C 独占 src/app.js、workspace-ui、检索与左侧。D 独占样式、模板和继承模块。src/features.js 的检索入口归 C，D 的模板逻辑独立提供，由 B 串行接线。右栏正式实现等待视觉确认。
2. C、D 可先按下列数据并行做纯逻辑与模块测试。B 接格式和宿主后，依次验证层级渲染、空白新建、分区和全局查找，再验真实跨端、故障与回退。只有 B 最终生成 qisi.html 与 FILES.sha256。
3. map.levelStyles 是可选的值快照，无模板引用。只有含新规则或新增显式关闭语义的图、内容模板、快照需要 minEditor 0.18.0。整库取实际最高要求，独立内容模板用 v8，旧 v1–v7 继续读。新规则单图落盘用 `{format:"qisi-map",version:2,minEditor:"0.18.0",map}` 封装，不在顶层暴露 nodes/rootId，内存及 documents.libraryText 中仍是普通 map。旧图无新语义时不批量改写、不强升格式。
4. 样式 v2 独立存放，首次加载只作内存投影。首次不兼容写入前保全可验证的旧库、样式及版本清单，失败拒写。旧宿主和不识别字段的读写器必须拒写，不允许降级清洗。回退在隔离副本恢复旧版，保留新版原件及新增工作。兼容副本不能代替原件。基础宿主无法读取时走新完整包。RC4 明确删除、范围校验、冲突隔离、草稿和未知回执保护均保留。

## 合成样例

```json
{
  "initial": {"libraryId":"demo","version":"s0","state":{"schemaVersion":1,"sections":[],"membership":{}}},
  "actions": [
    {"type":"create","id":"secA","name":"学习"},
    {"type":"rename","id":"secA","name":"资料"},
    {"type":"assign","mapId":"m1","sectionId":"secA"},
    {"type":"assign","mapId":"m1","sectionId":null},
    {"type":"remove","id":"secA"}
  ],
  "afterAssign": {"schemaVersion":1,"sections":[{"id":"secA","name":"资料"}],"membership":{"m1":"secA"}},
  "theme": {"kind":"theme","id":"t1","name":"示例","layout":"both","appearance":{"nodeShape":"rounded"},"levelStyles":{"root":{"fontSize":24},"first":{"fontSize":18,"fontItalic":true},"deeper":{"fontSize":14}}},
  "manual": {"fontItalic":false,"textColor":"#336699"},
  "expectFirst": {"fontSize":18,"fontItalic":false,"textColor":"#336699"},
  "expectDeeper": {"fontSize":14,"fontItalic":false,"textColor":"#336699"}
}
```

样例中 m1 已存在。第三步后直接移除或先移出再移除均回到初始空分区，m1 保留。层级断言仅比较列出的字段，改默认或删模板不改变已创建图。
