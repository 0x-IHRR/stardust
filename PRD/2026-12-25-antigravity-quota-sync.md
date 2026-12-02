# PRD：Stardust 同步上游恢复 Antigravity 额度显示

## 1. 背景与问题
- 当前使用的 Stardust `v1.2.10`（源仓库 `zds-xiaoxin/stardust` 最后更新于 2026-12-02）同步了上游 `pingdotgg/t3code` 早前移除旧版 `antigravityUsageLimits.ts` 探针的改动，导致界面与 `usage_limits` 无法读取 Antigravity 额度（返回 `stale: true, remainingPercent: null, windows: []`）。
- 官方 `agy` CLI（本机已验证 `1.6.4`）已新增只读命令 `agy usage --json`，上游 `pingdotgg/t3code` 也已通过 PR `#47750`、`#48745`、`#49811` 恢复安全额度读取与按模型家族分组展示。

## 2. 目标与范围
- 将 `zds-xiaoxin/stardust` Fork 到 `0x-IHRR/stardust`。
- 精准移植（cherry-pick / apply）上游 `pingdotgg/t3code` 的以下 3 个 PR：
  1. `#47750`：`fix(server): Antigravity limits return through agy usage`
  2. `#48745`：`fix(server): Antigravity limits refresh no longer skips the quota read`
  3. `#49811`：`fix(usage): group Antigravity usage limit rows by model family`
- 将 `stardust.version.json` 从 `1.2.10` 升级至 `1.2.11`。
- 触发 `0x-IHRR/stardust` 的 `.github/workflows/stardust-release.yml` 在云端自动构建 macOS (`arm64`) 与 Windows (`x64`) 安装包并生成 Draft Release，供本地直接下载覆盖安装（保留 `~/.stardust/userdata` 全部现有数据）。

## 3. 约束与验收标准
- 不改动数据库表结构与 `~/.stardust/userdata` 数据目录。
- 所有改动合入后无冲突、无语法/类型明显错误，云端 `stardust-release.yml` 构建通过并产出 `Stardust-v1.2.11-macOS-arm64.zip`。
- 清理本地临时克隆目录，不污染用户本地开发环境。
