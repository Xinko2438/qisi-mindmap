# 栖思本机恢复指南

如果只是某一笔还没存好，先在原来的浏览器或桌面窗口打开“草稿”，核对时间、差异和来源，优先恢复为副本。容量已满时先下载备份。下面的操作适用于需要退回旧程序或单独恢复分区、样式的情况。

在设置里打开导图文件夹，找到 maps 所在的上一级数据目录。停止相关服务前，请确认各窗口已保存并处理未确认操作。把整个数据目录复制到安全位置。不要在原件上尝试修复。

在新版程序目录打开 PowerShell。示例使用完整包自带的 Node，在其他环境可替换成已安装的 node。用实际绝对路径替换引号里的占位符。目标目录必须尚不存在，父目录须已存在。命令不会切换正在使用的图库。

## 退回 1.5.0-rc.4

首次保存新版样式或首次写入需要 0.18.0 编辑器的内容前，若当前图库仍兼容 RC4，服务会在数据目录的 `maps/_meta/compat-rc4/` 下建立带清单的快照。优先选择最后一次成功的 `documents-*`，只有样式升级时可用 `styles-*`。按清单 createdAt 和 mapCount 核对时间及数量。不要选择 .pending 开头的目录。

把 SNAPSHOT 换成选中的单个快照目录，把 NEW_DATA_ROOT 换成独立的新数据目录。

```powershell
& .\runtime\node.exe local/compat.mjs verify "SNAPSHOT"
& .\runtime\node.exe local/compat.mjs restore "SNAPSHOT" "NEW_DATA_ROOT"
```

两步必须返回 ok 为 true。若校验报错或输出中断，保留源目录，另选已核验的快照和新的目标目录。重新核对新目录的 maps、图数和内容模板，使用 RC4 在隔离配置打开该新目录，确认原图和旧样式可读，再做副本试写。不得在快照母本或新版原件上直接启动旧程序。

这是升级前时点的副本。升级后新增的编辑、层级规则、分区及新版默认仍留在新版原库。旧版无法表达这些规则，也不会自动把回退后的修改合回新版。若需要升级后的内容，保留新版原件并用对应新程序打开。

## 只核对恢复副本

可在旧程序文件夹打开一个新的 PowerShell 窗口，用空闲测试端口和新目录启动独立浏览器入口。将 PORT 换成未占用的高位端口号，将 NEW_DATA_ROOT 换成上一步的目标目录。启动前确保旧程序和新程序都已退出。

```powershell
$env:QISI_PORT = "PORT"
$env:QISI_DATA_DIR = "NEW_DATA_ROOT"
& .\runtime\node.exe local/start.mjs --no-open
```

在独立浏览器配置中打开命令输出的本机地址，核对后关闭测试页，在该 PowerShell 窗口按 Ctrl+C 停止测试服务并关闭窗口。需要继续使用新版时，保持原启动设置不变。

## 仅分区或样式中断

文档可用时，故障只影响对应的分区或样式。先保留原数据目录及其中的锁、.prior、.tmp 和 .previous。选择发生故障的一个命令，DATA_ROOT 是含 maps 的目录。

```powershell
& .\runtime\node.exe local/recover-catalog.mjs sections "DATA_ROOT" "NEW_DATA_ROOT"
& .\runtime\node.exe local/recover-catalog.mjs styles "DATA_ROOT" "NEW_DATA_ROOT"
```

新目录保留当前文档及另一份正常的元数据，只把故障项还原到最近一次写入前。原目录和未确认的变更保留。若文档有 writing.lock、两个元数据都损坏、快照缺失或验证失败，停止使用本次输出。不要删除保护锁或就地覆盖。保留原目录，选择更早的已验证完整副本另行核对。恢复工具不包含浏览器草稿、登录设置或设备路径。
