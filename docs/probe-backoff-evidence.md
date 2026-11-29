# 探活退避证据：离线设备 SSH 尝试频率（0.2.17）

对象：`modules/supervisor/remote.mjs` 的按设备探活退避。目标是让**不可达设备不再每次轮询都新开 SSH 连接**；验收标准是**冷却期内不再产生新的 SSH 连接**。

测量时间：2026-11-29 08:26（home，WSL2 `Linux 6.18.58.1-microsoft-standard-WSL2`，Node `v24.22.3`）。

## 1. 方法

| 项 | 做法 |
|---|---|
| 被测代码 | 旧：`master`（`a861b47`）`remote.mjs`；新：`fix/probe-backoff-20261129` |
| 设备 | `sshHost: probe-backoff.invalid`（RFC 2606 保留域名，DNS 立即失败，ssh 以 255 退出，不产生真实外连） |
| SSH 计数 | `settings.sshBinary` 指向记录包装脚本：先追加 `时间戳 + 完整 argv` 到日志，再 `exec /usr/bin/ssh "$@"`。日志行数 = 实际 ssh 进程数 |
| 轮询节奏 | 每 10s 调一次 `bridge.list()`，共 61s（t=0,10,…,60），与“每 10s 探活”的前提一致 |
| 判据 | 日志里两次尝试之间的间隔必须落在冷却窗口之外；冷却期内的轮询不得新增日志行 |

`bridge.list()` 是插件探活的唯一入口（`refreshRemote()` 调用它，`supervisor_remote list` 也调用它），因此该测量不依赖面板状态缓存。

## 2. 一分钟后：实际 SSH 次数

| 版本 | ssh 尝试次数 | 尝试时刻（相对秒） |
|---|---|---|
| 旧（无退避） | **7** | 0.000, 10.000, 20.002, 30.007, 40.009, 50.011, 60.014 |
| 新（退避） | **2** | 0.000, 40.013 |

新实现的每次轮询输出（`probeCooldown` 为设备行上的附加字段）：

```text
[new] t=    0s online=false error=unavailable cooled=false cooldown failures=1 step=30000ms retryIn=30000ms
[new] t=   10s online=false error=unavailable cooled=true  cooldown failures=1 step=30000ms retryIn=20019ms
[new] t=   20s online=false error=unavailable cooled=true  cooldown failures=1 step=30000ms retryIn=10017ms
[new] t=   30s online=false error=unavailable cooled=true  cooldown failures=1 step=30000ms retryIn=13ms
[new] t=   40s online=false error=unavailable cooled=false cooldown failures=2 step=60000ms retryIn=60000ms
[new] t=   50s online=false error=unavailable cooled=true  cooldown failures=2 step=60000ms retryIn=50224ms
[new] t=   60s online=false error=unavailable cooled=true  cooldown failures=2 step=60000ms retryIn=40221ms
```

- t=10/20/30 的轮询全部 `cooled=true`，日志没有新行 —— **冷却期内零 SSH 连接**；
- t=30 的轮询比首次失败的 30s 冷却窗口早 13ms，因此仍然不发连接，下一次真实尝试落在 t=40（第二次失败，冷却升到 60s）；
- t=40 之后到 t=100 都在 60s 冷却窗口内，t=50/60 依旧零连接。

## 3. 一小时尝试预算（状态机，注入时钟）

同一状态机跑 1 小时、每档节奏下的尝试次数（旧实现没有退避，每个轮询就是一次连接，因此“旧”等于轮询次数）：

| 轮询节奏 | 旧 | 新 | 新的尝试时刻（秒） | 新的间隔（秒） |
|---|---|---|---|---|
| 10s | 361 | **10** | 0, 30, 90, 210, 510, 1110, 1710, 2310, 2910, 3510 | 30, 60, 120, 300, 600, 600, 600, 600, 600 |
| 60s | 61 | **10** | 0, 60, 120, 240, 540, 1140, 1740, 2340, 2940, 3540 | 60, 60, 120, 300, 600, 600, 600, 600, 600 |

60s 档前两个间隔仍是 60s，因为轮询本身只有 60s 一次——退避不会让健康检查比轮询更频繁，只会在失败后把下一次尝试推后。

## 4. 与线上配置的差异（必须记录）

用户前提里的“每 10s 探活”指的是 supervisor 的刷新节拍。线上 `/home/xbugs/dsh/zzl/dsh/profiles/web/cordis.patch.yml`（以及历史备份）里：

```yaml
- id: dsh-task-center
  config:
    supervisor:
      pollMs: 10000        # 刷新节拍
      remoteIdleMs: 60000  # 真实探活间隔下限：max(10000, remoteIdleMs) = 60s
```

`refreshRemote()` 的判定是 `Date.now() - lastRemoteListAt >= Math.max(10000, config.remoteIdleMs)`，因此**当前线上设备探活实际为每 60s 一次**，不是 10s；`pollMs: 10000` 只影响本地状态刷新。上表 60s 档即为线上节奏：一小时 61 次 → 10 次。

不受该节拍限制的入口只有 `supervisor_remote` 的 `list` 动作（手动显式调用），退避对同样生效，因为冷却判断在 `probe()` 内、与调用方无关。

## 5. 复现

```sh
# 旧实现
git -C <repo> show master:modules/supervisor/remote.mjs > /tmp/probe-freq/old/remote.mjs
# 同上补齐 efficiency.mjs / token-guard.mjs / remote-helper.py
# 包装脚本记录每次真实 ssh
SSH_ATTEMPT_LOG=/tmp/probe-freq/logs/old.log node /tmp/probe-freq/probe-frequency.mjs old /tmp/probe-freq/logs/old.log
SSH_ATTEMPT_LOG=/tmp/probe-freq/logs/new.log node /tmp/probe-freq/probe-frequency.mjs new /tmp/probe-freq/logs/new.log
wc -l /tmp/probe-freq/logs/old.log /tmp/probe-freq/logs/new.log   # 7 / 2
```

单元测试把这些边界固定下来（无需真实等待）：`modules/supervisor/remote-backoff.test.mjs` 覆盖阶梯与封顶、成功重置、可配置阶梯、同设备单探活、设备并行、枚举失败不冷却。
