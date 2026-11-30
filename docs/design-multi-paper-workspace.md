# 多篇论文共用钉板

F10 要解决两个阅读场景。写综述时，读者可以把论文 A 和 B 的结果表放在一起，关掉原文后仍能比较。读到 A 的引用 `[14]` 时，读者可以在新标签页打开被引论文 B，再把 B 的图加入同一工作区。

**推荐把工作区卡片保存为带来源的独立快照，另存一份可清理的 WebP 缩略图。** 普通浏览只读本地卡片和缩略图。需要看清小字、调整裁切或跳回原文时，才取对应的 PDF。这样，即使第六篇论文挤出了第一篇的 PDF，两篇结果表仍有机会并排显示。下文的容量上限和迁移起点来自现有代码；缩略图尺寸、预算及新表均为设计值。

## 1. 数据模型与存储边界

### 三个入口如何共享

| 入口 | 当前单篇钉板 | 拟议的工作区 |
| --- | --- | --- |
| 网页阅读器 / 同源安装的 PWA | 网页来源（origin）的 IndexedDB `refpin.papers`。钉选在 `archives[paperHash].pinnedItems`，可用的原件在 `pdfBlobs[paperHash]`。 | 使用同一库的新表。同一浏览器配置、同一来源的标签页可共同编辑。不同部署来源各有一份。 |
| 扩展全屏阅读器 `reader.html` | 与网页共用 `src/main.tsx` 的 `App` 和 `src/storage/paperDb.ts` 的 `openDatabase`，数据落在 `chrome-extension://<扩展 ID>` 的 IndexedDB。 | 使用扩展来源的新表。与同配置、同扩展 ID 的侧栏共享，与网站的同名库隔离。 |
| 扩展侧栏 | `src/extension/sidepanel/SidePanelApp.tsx` 的 `addPinForDoc` 按 `docKey` 分组。`src/extension/urlRules.ts` 的 `normalizeDocKey` 去掉 URL 片段；手选文件由 `handleLocalFileFallback` 生成 `local:<文件名>:<字节数>`。`src/extension/sidepanel/pinStorage.ts` 的 `serializePins` 写入 `chrome.storage.local['refpin.sidepanel.pins.v1']`，按更新时间最多留 40 篇。 | 侧栏页面直接读写扩展来源的工作区表。原有按地址保存的单篇钉板继续使用原键。「加入工作区」才把读者选中的一张 PDF 卡片复制进 IndexedDB。 |

`src/extension/sidepanel/pinStorage.ts` 的 `stripPinForStorage` 去掉 `data:`、`blob:` 图像，普通远程图片 URL 等描述信息可能保留。`SidePanelApp` 在 PDF 解析后用 `needsPdfRecrop` 筛出有页码和裁切框、缺图的 PDF 非文献项，逐项补图。网页 DOM 锚点、HTML 表格及侧栏屏幕框选有各自的定位方式。首版接入有明确 PDF 来源和页码的卡片（含阅读器带页面坐标的框选、文献和术语）。侧栏纯 DOM 项、屏幕截图继续在原单篇钉板使用；有 PDF 版本时可在解析后的 PDF 中重新选择图表。网站与扩展间的转移走用户主动导出、导入的档案。

### 身份、表与写入

论文身份沿用 `src/engine/pdfLoader.ts` 的 `computePdfFingerprint`、`loadReaderPdf`。字节输入在 2 MiB 以内做全文 SHA-256，更大时对长度和首、中、尾各 512 KiB 采样求摘要；字符串输入计算带 `url:` 前缀的摘要。`src/App.tsx` 的 `openPaper` 对网页内置示例还使用稳定的 `/samples/…` 键。文件改名不改变字节指纹，URL 键和字节指纹则可能不同；采样指纹也不是完整性证明。工作区直接沿用阅读器给出的 `paperHash`。侧栏的 `parsePdfBuffer` 目前只调用 `loadPdfDocument`，接入时须在 pdf.js 接管缓冲区前用同一算法取指纹，并将结果绑定本次解析请求。旧侧栏卡只有地址，重开同一 URL 或同名同大小的文件不能证明版本相同；加入前对照本次解析的页码和图表，无法确认时让读者在当前 PDF 重新选取。

侧栏还需要保留本次解析输入的 `File` 或 `Blob`，因为目前 `SidePanelApp.tsx` 的 `fetchAndParsePdfUrl` 只把缓冲区交给 `parsePdfBuffer`。读者加入卡片时，若原件符合 15 MiB 限制，可用 `src/storage/paperDb.ts` 的 `savePdfBlob` 写入扩展来源的 PDF 缓存。这样全屏阅读器能直接按指纹取原件，即使还没有对应的单篇档案。写入失败或文件超限时仍可加入卡片，提示下次跳回可能需要重选原件。

建议将 `refpin.papers` 从 **v2 升到 v3**，新增三张表。

| 表 | 主键与索引 | 保存内容与用途 |
| --- | --- | --- |
| `workspaces` | 主键 `id`（UUID） | `name, createdAt, updatedAt`。用 ID 传递工作区，重命名后仍可从另一标签页继续加入。 |
| `workspacePins` | 主键 `cardId`（UUID）；唯一索引 `[workspaceId, paperHash, sourcePinId]`；排序索引 `[workspaceId, position]` | 保存索引字段、`sourceTitle, sourceFileName, sourceNumPages, sampleId?`、加入时间、`cropRevision` 及一份 `PersistedPinnedItem`。其中 `sourcePinId = 快照.id`，保留论文内的资产、文献、术语或框选键。`sourceTitle` 取可用的来源标题，否则取文件名。 |
| `workspaceThumbnails` | 主键 `cardId`；索引 `lastUsedAt` | `blob, bytes, width, height, cropRevision, lastUsedAt`。只存派生的缩略图，元数据表中始终没有图片字节。 |

快照通过 `src/storage/paperDb.ts` 的 `stripPinnedItemForStorage` 创建。`src/types/paper.ts` 的 `PersistedPinnedItem` 已包含页码、相对页面左上角的归一化裁切框、初始裁切框、标题、文字、文献和折叠状态。图表键仅在一篇论文内有效：A 和 B 的 `fig-1` 是两张卡，向同一工作区重复加入 A 的 `fig-1` 只定位已有卡片。改名、调整裁切、排序或移除只作用于选中的工作区副本。来源钉选取消、单篇档案删除或被淘汰后，快照仍可读。

每次增删或移动在一次读写事务中读取最新成员、校验工作区仍存在、更新受影响的行与工作区时间。删除工作区时同时删除所属卡片和缩略图。两个标签页同时加入同一项，第二次加入返回已有卡片。事务提交后用同源 `BroadcastChannel` 通知其他视图按工作区 ID 重读，重新获得焦点时也重读。缩略图异步编码，写入前在事务内检查卡片仍存在且裁切版本一致，避免删除后复活或旧图盖住新裁切。读图时也比对裁切版本，过期的图按缓存缺失处理。切换工作区是当前标签页的选择。

**迁移路径。** `src/storage/paperDb.ts` 的 `openDatabase` 现有 v1 → v2 逻辑通过 `migratePaperArchive` 为旧档案补 `highlights: []`。升级时分步判断版本：全新安装创建两张旧表及既有索引；从 v1 直升保留批注迁移；所有低于 v3 的库再建三张新表。新表初始为空，已有钉选由用户选择加入，无需扫描 PDF、生成图片或改写侧栏旧键。保留升级事务整体回滚、`onblocked` 提示关闭旧标签重试、`onversionchange` 关闭旧连接的行为。`runTransaction` 目前固定打开两张旧表，工作区操作应显式选择其事务涉及的表，并报告元数据写入失败。

## 2. 另一篇 PDF 未打开时，图从哪里来

当前 `src/store/useReaderStore.ts` 的 `setPdfDocument` 把有裁切框的图像项标为待恢复。`src/App.tsx` 的 `openPaper` 用活动文档逐张恢复。`src/engine/assetExtractor.ts` 的 `recropPageRegion(doc, pageNumber, rect, scale, signal)` 需要对应的 `PDFDocumentProxy`，默认按 2 倍渲染页面再裁切，返回内存中的 WebP data URL，编码不支持时回退 PNG。坐标和页码单独不能生成像素。

| 方案 | 能解决什么 | 成本与失效条件 |
| --- | --- | --- |
| **a. 工作区另存 WebP 缩略图** | 加入时利用已有裁切图生成小图；没有原件、离线或重启后也能立即比较。参考文献和术语直接显示文字。 | 有额外写入，细密表格放大后可能看不清。缓存被清理后仍需原件补图。 |
| **b. 要求来源 PDF 已缓存** | 能离线跳页、重裁、导出高清图；无需持久化第二种图片。 | `src/storage/paperDb.ts` 的 `savePdfBlob` 仅收 **≤15 MiB/份，最多 5 份**，按 `lastOpenedAt` 淘汰，理论上最多 75 MiB 原件。`loadPdfBlob` 读取会刷新时间。单篇档案另限 30 篇，淘汰或删除档案也会删除对应 PDF。网页示例有 `sampleId`，不存 Blob；扩展示例按普通下载文件处理。即使只有两篇，任一超限就无法保证恢复；缓存命中仍要解码渲染。 |
| **c. 按需后台加载来源 PDF 重裁** | 能按实际操作取得更清晰图像。用本地 Blob 加载独立的 pdf.js 文档，对目标页调用 `recropPageRegion` 即可，无需切换正文或运行整篇 `parsePaper`。 | 冷启动有解码延迟和整页位图的内存开销；缺失原件时，仅靠坐标无法恢复。远程重取还受授权、断网及地址失效限制。 |

**采用 a 作为列表预览，b 提供可用原件，c 只服务一次明确操作。** 建议长边最多 768 px，保持比例、避免放大小图，WebP 质量先取 0.8。预算假设每张 30–100 KiB，100 张约 2.9–9.8 MiB，均为估算。建议每个来源库的缩略图总预算先设 32 MiB，单图上限 256 KiB。按实际 `Blob.size` 记账；超大图降尺寸再编码，仍超限则只保留卡片。实施时用线稿、密集结果表和扫描图核实大小及可读性，再定参数。

先提交元数据，再独立提交缩略图。超预算按最近浏览时间淘汰旧缩略图；遇浏览器配额不足时清理缩略图后重试一次。若元数据本身也写不进，提示加入失败并保留原卡。若只有图片失败，显示来源、页码、标题和「重新生成预览」。提供「清理工作区预览缓存」，并说明清理后缺原件的图需要重选文件。这个预算与五份 PDF 的上限分开，**不保证浏览器仍有相应配额**。

读列表仅查询本地缩略图。高清放大、重新生成或导出时，依次尝试指纹匹配的活动文档、`loadPdfBlob(paperHash)`、可离线取得的对应内置示例；都缺时提示选择原 PDF。后台裁切在有 Canvas 的阅读器或侧栏页面内串行执行，按来源复用短期文档，取消时传入 `AbortSignal`，完成或失败后销毁临时文档。显示 Blob 用临时 object URL，最后一个使用它的卡片或浮窗释放后再撤销。滚动卡片不会触发原件下载。

## 3. 加入、对照与跳回

1. **加入。** 在预览卡和已钉卡菜单提供「加入工作区」，选择已有工作区或命名新建；原有「钉住」继续用于单篇钉板。钉板标题处可切换「当前论文 / 工作区」。侧栏使用相同的选择器，把当前解析出的 PDF 钉选转换为快照。没有打开来源论文时，也能从首页或侧栏进入已存工作区。
2. **对照。** 工作区默认按手动顺序，方便把 A、B 的两张表排在一起。折叠和展开时均展示“来源短标题 · 第 N 页”，同名来源附短指纹，完整身份取全长指纹；可按来源筛选。文字区分来源，沿用琥珀色与三种主题。前端操作用 `cardId`，查询原文用 `paperHash + sourcePinId`。`src/components/dock/PinDock.tsx` 的 `PinDock` 现以 `backlinksMap[item.id]` 取回链，“本页相关”也基于当前页。工作区只在对应论文的解析结果可用时显示回链、解释及相关上下文，避免把 A 的同名图用于 B。
3. **跳回。** 卡片保留单击标题定位、双击改名，并提供「打开来源」按钮。同篇时走 `src/App.tsx` 的 `handleJump` 定位页码和裁切框。跨篇时先解析本地来源，必要时让读者重选并校验指纹；失败、选错或取消时留在 A。取得可打开的 B 后，保存 A 的档案和阅读位置，再切入 B。网页示例按对应 `sampleId` 和原指纹规则打开，避免误绑定同名本地文件。
4. **定位时机。** 现有 `openPaper` 会先清当前状态；实现跨篇跳转应先验证来源及加载结果，保存成功后再提交切换。将目标 `paperHash, pageNumber, cropRect` 作为一次性导航意图传入，B 的 viewer 就绪后按页定位、闪示区域，优先于 B 上次的滚动位置。快速连点只执行最后一次。工作区及排序跨切换保留；单篇的页内历史仍属于各自论文。侧栏通过扩展来源的 `reader.html` 打开目标工作区卡，由全屏阅读器按同一套规则解析；现有 `src/extension/sidepanel/SidePanelApp.tsx` 的 `jump` / `launchReader` 取当前标签的 PDF，新入口必须从所点卡片取来源。

## 4. 从 A 的引用 [14] 打开 B，再钉 B 的图

1. **先读引用。** `src/App.tsx` 的 `handleMentionClick` 已会锁定预览。`src/components/peek/HoverPeekCard.tsx` 的 `HoverPeekCard` 显示当前选中的 `ReferenceEntry`，组合引用可选中其中的 [14]。在此保留原有定位、钉文献和复制 BibTeX，另提供「在 RefPin 打开开放获取 PDF」。未识别出文献条目时保留正文定位和本地选文件入口。
2. **由读者开启联网补全。** `src/components/peek/ReferenceDetails.tsx` 的 `ReferenceDetails` 会先调用 `getCachedScholarMetadata`，仅在 `scholarLookupEnabled` 开启时调用 `lookupScholarMetadata`。沿用默认关闭的设置，首次开启前说明服务方与实际发送字段（DOI 或检索标题，缺标题时现有代码会使用该条引用文本，最多 500 字符），取得同意后才发请求。命令面板与侧栏走同一同意入口。工作区列表仅显示已有元数据，用户打开某条文献详情才应用补全设置。关闭时取消在途查询，继续提供本地条目和可用的缓存。此流程只使用该文献的检索信息，不上传 PDF、图表或整篇正文。
3. **筛选可打开的结果。** `src/services/scholarLookup.ts` 的 `lookupScholarMetadata` 优先本地缓存，再查 OpenAlex，未取得匹配才回退 Crossref；按 DOI 相等或标题相似度至少 0.78 匹配。`openAlex` 读取最佳 OA 位置的 PDF URL，`crossref` 仅接受有生效开放许可且版本适用的 PDF 链接。结果只保留 HTTPS 候选；命中元数据也可能没有 `openAccessPdfUrl`。现有 `ReferenceDetails` 只显示直达外站的链接。新入口展示匹配标题和目标域名，供读者核对；无链接、超时或离线时仍可手选 B 的 PDF。
4. **另行同意取原件。** 选择目标工作区，点击后在用户手势内打开同源的新阅读器标签（扩展用 `src/extension/fullReader.ts` 的 `openFullReader` 扩充启动参数）。建议专用片段传工作区 ID 和 OA 候选地址；新页先消耗并移除片段，仅展示待打开的来源。使用独立、默认关闭的「允许从开放获取站点下载 PDF」选项，首次解释下载对象并征得同意，之后仍须针对该论文点「从〈域名〉打开」。查询同意、历史记录或收到启动参数本身都不触发下载。工作区 ID 只在本地使用。
5. **本地解析并加入。** OA 入口单独校验公开 HTTPS 地址、响应大小及 PDF 文件头。参考 `src/services/arxivFetch.ts` 的 `publicHttpsUrl`、`fetchPdfBytes` 和 `openRemotePdf`：现有网页通路对一般站点要求路径以 `.pdf` 结尾，直接读取受 CORS 和重定向限制，网页下载上限为 40 MiB；扩展现有原生通路对 HTTP(S) 使用 `credentials: 'include'`，与网页实现不同。建议 OA 下载在两端均省略凭据并限流式读取至 40 MiB。遇不支持的地址、权限或校验失败，允许读者自行下载后从新标签选择文件。保留现有桥接的固定站点范围和 `src/extension/pdfBridge.ts` 的 `trustedReader`、`handleBridge` 校验。部分出版站的直读成功率须在实现期验证。

   B 作为普通 PDF 在本机经过 `src/engine/pdfLoader.ts` 的 `loadReaderPdf` 和 `src/engine/parsePaper.ts` 的 `parsePaper`。读者在 B 的图表索引或预览中点「加入〈工作区名〉」，记录的是 **B 的指纹和 B 的页码**。A 原标签保持阅读位置，工作区收到变更后即可看到两张表。如果 B 超过 15 MiB 但符合下载限制，本次仍可解析和留缩略图，下次打开原文可能需要重选文件。

## 5. 导出与窗口行为

| 功能与现有依据 | 工作区的处理 |
| --- | --- |
| **导出笔记。** `src/App.tsx` 的 `handleExport` 和 `src/extension/sidepanel/SidePanelApp.tsx` 的 `exportNotes` 都按当前论文构造笔记。`src/services/noteExporter.ts` 的 `buildStudyNotesMarkdown` 按论文内 ID 关联回链，`exportStudyPackZip` 用传入的单个 PDF 以 2.5 倍重裁后再尝试卡片图片。 | 保留「导出当前论文」，在工作区提供「导出工作区」。复制 Markdown 时按来源分节，标注标题和页码，只导出所选工作区的卡片。ZIP 按 `paperHash` 选择本地文档，资源名使用 `paperHash/cardId` 并与实际图片格式一致。缺原件则直接写缩略图 Blob 并注明缩略图；两者皆缺则保留说明、报告缺图数量。回链只从该来源取，导出全程可离线。 |
| **阅读档案。** `src/storage/readingBackup.ts` 的 `createReadingBackup`、`parseReadingBackup` 当前处理 `refpin-backup` v1，导出档案元数据与设置，无 PDF；`src/storage/paperDb.ts` 的 `mergePaperArchives` 按本地 Blob 实际存在情况重算 `hasCachedPdf`。 | 备份文件版本与数据库版本分开。新增备份 v2，携带工作区及卡片元数据、顺序和来源快照，排除缩略图、PDF 与联网同意状态；新阅读器兼容 v1，旧阅读器只识别 v1。新增工作区先校验 ID、来源指纹、页码和裁切范围，再按完整工作区事务导入；同 ID 同内容跳过，内容冲突时保留本地，可由读者另存为新工作区并重映射 ID。允许来源档案缺失，导入后按指纹重连、再生成预览。侧栏旧地址钉板保持原有备份范围，已加入扩展工作区的卡片可从全屏阅读器备份。 |
| **弹出钉板。** `src/components/dock/useDockPopout.ts` 的 `useDockPopout` 使用 Document Picture-in-Picture，随 `paper` 更换关闭；`src/App.tsx` 的 `App` 把同一个钉板通过 portal 渲染至子窗。 | 单篇模式沿用现有生命周期；工作区模式绑定工作区会话，A → B 时保留弹窗。操作仍交主阅读器保存和切文，不建立第二份钉板状态。关闭子窗后回到原停靠边；宿主退出时关闭子窗，不支持弹出的环境继续用停靠钉板。 |
| **多个放大浮窗。** `src/components/dock/usePreviewWindows.tsx` 的 `openPreviewWindow` 以 `asset.key` 去重。`src/components/dock/previewWindows.ts` 的 `openPreview` 默认上限 6 个；`LightboxModal` 按宿主窗口渲染。目前 `openPaper` 和侧栏切换 `docKey` 均会清浮窗。 | 工作区浮窗使用带工作区作用域的 `cardId` 作为显示键，标题带来源；保留每宿主的置顶与 Esc 规则及总数上限。A、B 的同名图可以同时放大，切论文只清单篇浮窗。关弹出钉板时将其浮窗交回主窗，退出工作区或删卡时关闭对应浮窗并释放图像。只有缩略图时标明清晰度，并提供「载入原图」。 |

## 6. 可独立合并的实现任务

以下四项可分批启用。第 1 项提供本地存储契约，第 2 项交付完整的离线对照；其后的导出与 OA 入口可分别合并。

| 任务 | 范围 | 验收标准 |
| --- | --- | --- |
| **1 · 存储与预览缓存** | v3 迁移、工作区事务、来源键、缩略图编码、预算及删除清理。 | 自动化覆盖全新、v1、v2 升级；旧钉选、批注、PDF 均可读。两标签同时加入同一图只有一行，两篇同键图各有一行。配额不足仍能保留已保存的元数据，删卡或改裁切后迟到的编码结果不能写回。 |
| **2 · 三个入口的离线对照** | 网页及全屏阅读器的选择器、来源标签、跨篇导航、弹出与放大；侧栏 PDF 指纹及工作区适配。 | 离线从 A、B 加入同名表，在重启、打开第六篇、来源大于 15 MiB 后仍能看已缓存缩略图；清掉缩略图后文字和页码仍在。选错文件或取消留在原论文，选对后定位目标区域。侧栏加入的图在扩展全屏页可见，网站工作区独立；旧侧栏记录重开后仍按地址恢复。两张同名图可同时放大，工作区弹窗切文后可继续操作。 |
| **3 · 工作区笔记与档案** | 工作区 Markdown / ZIP、本地分来源取图、备份 v2 与 v1 兼容。 | 两篇各有 `fig-1` 的 ZIP 中，图、标题、页码与各自原文一致；只有缩略图或完全缺图均能完成并给出相应说明。v1 仍可导入；v2 在空库往返保留顺序和来源，重复导入不增卡，冲突不覆盖本地修改；重选来源可补回预览。单篇导出沿用原有内容。 |
| **4 · 从引用打开 OA 论文** | 引用卡与命令面板的联网同意、目标工作区传递、新标签下载与失败回退。 | 关闭联网且无缓存时，点击 [14] 发出零个外部请求；仅同意元数据查询时没有 PDF 请求。开启下载并点选来源后，新标签可加入 B 的图，A 的工作区能看到正确来源。覆盖无 OA、缓存无链接、取消、断网、CORS 或超限，以及手选文件完成同一流程。 |

每项功能合并前按仓库约定运行 `npm test`、`npm run build`、`npm run build:ext`；新增存储和服务逻辑有 Vitest 覆盖。新入口提供可点击控件，新增界面文案在中英文词典同步维护。
