# 栖思 · 思维导图

一款本地优先的思维导图工作台。使用和再分发遵循 [MIT 许可证](LICENSE)。

栖思是一个本地运行的思维导图网页，提供节点编辑、关系线、图文内容、导图备份与导入导出。使用桌面浏览器打开 `qisi.html` 即可体验，无需服务器或账号。

## 数据与隐私

浏览器本地存储不加密。请定期导出备份；清理浏览器数据或更换浏览器可能导致本地记录不可用。便携 HTML 包含整个资料库、备注、参考资料、模板及历史快照，分享前请核对。页面不主动上传资料，但点击外部链接会访问对应网站。

## 构建和测试

需要 Node.js 18+。运行 `npm run build` 生成本目录的 `qisi.html`；当现有页面与新生成内容不同时默认拒绝覆盖，确认后可运行 `node build.cjs --force`。`npm test` 运行本地逻辑与候选检查。浏览器测试另需 Playwright 与浏览器，设置 `PLAYWRIGHT_PATH` 和 `BROWSER_PATH` 后运行 `npm run test:browser`。

本次仅验证本机 Windows、Node 和隔离 Chromium 浏览器的部分流程；非 Chromium 浏览器、其他操作系统、原生系统保存对话框、剪贴板及中文输入法尚未完整验证。`tools/zhijian.cjs` 当前作为构建依赖保留，其独立 CLI 是旧版枝间，不是栖思 CLI。

## 许可证

本项目采用 [MIT License](LICENSE)。包配置保留 `private: true`，以防意外发布至 npm；这不影响 GitHub 源码的 MIT 许可。
