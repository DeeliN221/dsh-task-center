# 样例说明

本目录 JSON 由隔离测试 Host（临时 `DSH_HOME`、合成卡片）生成，用于展示字段形状与调用方式，**不是真实生产回执**。生产回执以 `$DSH_HOME/task-board/path-migration-audit/` 与 ledger 顶层 `migrationCommits` 为准。

- `preview.json`：`GET /api/task-board/path-migration/preview?taskId=demo-card`
- `apply-response.json`：`POST /api/task-board/action` 后的快照摘要
- `audit.json`：`GET /api/task-board/path-migration/audit?limit=1`
