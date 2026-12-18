# 独立智能体派发

`dsh-task-center/dispatch` 通过官方 A2A 1.0 JavaScript SDK 提供智能体间任务派发，复用 DSH 原生执行会话和已配置的模型。任务派发与回报可独立运行，任务中心启用时订阅同一份状态。

## 配置设备

在目标 profile 的依赖中安装本包，再在 `cordis.patch.yml` 插入独立入口。设置文件是站点私有配置，由部署者指定绝对路径。

```yaml
- insert:
    - id: dsh-agent-dispatch
      name: dsh-task-center/dispatch
      config:
        settingsFile: /home/owner/.dsh/agent-dispatch/settings.json
```

设置示例。`roots` 必须对应执行设备上的实际目录，`workers` 中的 provider、model 和 agentPreset 必须是该设备已配置的值。示例中的模型需要相应的 Magpie 连接器。

```json
{
  "device": "home",
  "endpoint": "http://192.168.10.12:3085/a2a",
  "roots": ["/home/owner/projects"],
  "workers": [
    {
      "id": "flash",
      "description": "常规执行",
      "provider": "dsh-magpie-connector-deepseek",
      "model": "deepseek/deepseek-flash"
    }
  ],
  "defaultWorker": "flash",
  "inbound": [
    {"id": "work", "tokenFile": "/home/owner/.dsh/agent-dispatch/work-to-home.token"}
  ],
  "peers": [
    {
      "id": "work",
      "url": "http://127.0.0.1:3080",
      "tokenFile": "/home/owner/.dsh/agent-dispatch/home-to-work.token",
      "roots": ["/home/worker/projects"],
      "workers": ["flash", "agy", "copilot"],
      "ssh": {"host": "work", "wslDistribution": "Ubuntu", "port": 3080}
    }
  ]
}
```

每个方向使用独立的随机令牌，至少 32 个 URL 安全字符，文件仅允许所有者读取。目标设备的 `inbound` 使用发送设备对应的令牌。令牌通过 HTTPS 或已配置的 SSH 加密通道传输。直连 HTTP 仅允许回环地址，经 SSH 可访问目标机上使用回环或 RFC 1918 私网 IPv4 地址监听的原有 DSH Web 服务。`peers[].url` 填目标机实际监听地址及端口，`ssh.port` 必须与该 URL 的端口一致。目标机的 Python 3 转发 HTTP/SSE，WSL 设备需要指定实际发行版。目标设备的 Agent Card 应声明发送方配置的 `/a2a` 地址。ACP 模型可用 `provider: "acp:agy"` 或 `provider: "acp:copilot"` 加上该引擎公布的模型 ID，模型选择成功后会持久绑定实际执行会话。

## 使用

先调用 `dispatch_agent` 的 `devices` 查看配置，再以 `start` 提交明确的设备、模型路线、工作目录、完整任务与验收标准。需要独立校验的文件填入 `artifacts`。提交返回任务 ID 后，可按 `status` 查询原派发记录。`cancel` 请求停止执行并跟踪确认状态。重试同一个派发请求时复用原 `requestId`。DSH 发起的任务复用原远端派发的凭据遮蔽与未替换占位符检查。

兼容的外部智能体可以读取 `GET /.well-known/agent-card.json` 后对 `POST /a2a` 使用 A2A 1.0 JSON-RPC。支持 `SendMessage`、`SendStreamingMessage`、`GetTask`、`ListTasks`、`CancelTask`、`SubscribeToTask`。默认工作目录与路线由目标设备配置。DSH 派发元数据位于 `metadata.dsh`，包含 `cwd`、`worker`、`artifacts`。当前入口处理单条文本任务，续派新的工作需使用新的消息身份。订阅使用 SSE，断开后通过原任务 ID 恢复。HTTP 入口使用按设备配置的 Bearer 令牌隔离任务，禁止外部调用方指定任意模型、目标网址或访问未批准的工作目录。

## 状态与恢复

任务记录默认持久保存在 `$DSH_HOME/agent-dispatch/records`。发送方与执行方使用稳定消息、任务和请求身份。连接异常保留最近确认状态与错误，服务重启后对账原身份。取消请求与执行终态分别记录。原会话存在时，回调通过原生消息队列持久接收。原会话已删除、归档或其智能体尚未激活时，结果可通过状态查询，回报会保持待恢复状态。系统不会把迟到回报重定向给其它对话。

`completed` 表示执行结束，有待主管按验收标准核对结果。声明文件在执行方单独读取并生成 SHA-256 与字节数，单文件上限 64 MiB。总计不超过 256 KiB 的原始内容可随 A2A 产物返回，由发送方重新计算摘要。大文件返回设备生成的摘要，需要额外现场核验。文件内容与模型摘要均作为任务资料处理。

任务审阅中的「派发」读取同一服务的状态。拥有者还可访问 `/plugins/dsh-agent-dispatch/state` 获取近期派出与接收记录。老看板执行的精确远端任务 ID 保持可对账，已有历史仍由原账本保存。
