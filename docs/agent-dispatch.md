# 独立智能体派发

`dsh-task-center/dispatch` 通过官方 A2A 1.0 JavaScript SDK 提供智能体间任务派发，复用 DSH 原生执行会话和已配置的模型。任务派发与回报可独立运行，任务中心启用时订阅同一份状态。

执行目录与目标设备上已登记的工作区路径完全一致时，新会话会显示在该工作区。指定子目录时不会自动归到上级工作区。未登记的目录仍按原路径执行，不会自动创建工作区。要让顾问的会话出现在仓库下，请先在目标设备登记仓库根目录，再以其完整路径派发。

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

## 私聊管家

私聊管家默认关闭。它面向同一个站点所有者的多个私聊，使用本机执行会话。先在同一宿主加载支持管家的 `dsh-im`、独立派发和任务审阅界面，再把下面的 `steward` 字段加到设备设置。替换站点 HTTPS 地址和已有项目目录。`site` 只含协议、主机和可选端口，须与浏览器打开的站点一致。重载配置后生效。

```json
{
  "steward": {
    "enabled": true,
    "site": "https://dsh.example.org",
    "worker": "flash",
    "dispatch": true,
    "crossRead": false,
    "crossWrite": false,
    "notify": false,
    "projects": [
      {"name": "采购", "keywords": ["报价", "供应商"], "cwd": "/home/owner/projects/purchasing", "artifacts": ["报价对比.md"]},
      {"name": "网站", "keywords": ["登录"], "cwd": "/home/owner/projects/site"}
    ]
  }
}
```

1. 所有者登录网页，打开「派发」里的「私聊管家」，选定机器人和账号。要发起或补充任务，须同时开启 `dispatch` 和「允许此私聊派发和补充任务」。消息明确禁止异步派发时不能派发。新码会替代同一机器人账号的旧码，默认 5 分钟有效。
2. 复制绑定指令，只发给该机器人私聊。回到网页刷新，核对确认码、发件人和聊天后确认绑定。换号后重新绑定。仅绑定本人控制的聊天。默认列出可用的微信、企业微信机器人、企业微信应用和飞书账号。可用 `endpoints` 限制账号列表，每项包含 `channel`（`weixin`、`wecom`、`wecomApp` 或 `feishu`）、`botId` 和完整的 `account` 指纹。
3. 发送「对比甲乙两份报价」，再问「报价比到哪了」。用「报价里也算上安装费」补充要求。相似任务会要求选择，也可直接写回执中的 `#编号`。先发图再发文字时，写明「这张图」和目标项目可选最近一条待用附件。连续发图可写「这两张图」按发送顺序合用，或在平台提供原消息编号时引用指定图片。每项最多 8 个附件，默认合计 8 MiB。多项目或多个目标请分别标明。
4. 会话忙时补充先排队。网页有新输入时先核对原会话，再回复「仍然追加 #编号」或「放弃补充 #编号」。只有已接纳且核验通过的执行会话能提供链接。打开链接仍须通过站点登录和访问检查。核对结论和约定文件后，回复「确认验收 #编号」。

`dispatch`、`crossRead`、`crossWrite` 和 `notify` 均默认关闭。开启 `crossRead` 后，其余已绑定私聊可主动查询这位所有者的任务、摘要和会话链接。跨端补充还需 `crossWrite` 且双方均有派发权限。开启 `notify` 后，只有发起私聊会收到主动发送的会话链接、待答问题和待验收结果。发送前确定失败且可恢复时才重试，默认最多尝试 3 次。平台回执不明时不会自动重发。网页「派发」中会显示送达提示。在发起私聊发送「查询 #编号」可取回当前可用的进度、结果和会话链接。服务关闭时，确认尚未开始发送的通知会在重启后重新核对任务和权限。

项目使用 `roots` 内的真实目录。`artifacts` 是相对该目录的交付文件清单，每次完成都会核对。执行模型可接收任务、补充内容及附件路径，能否读取附件取决于执行会话权限。普通聊天仍沿用原通道。

若要自动选顾问，在项目的 `advisors` 数组中配置 `name` 和 `folder`。同名顾问在各项目中须指向同一真实绝对目录。每次咨询都会重新读取其中的 `AGENTS.md`，再按问题选取本目录和 `artifacts`、`materials`、`资料` 子目录中相关的 Markdown 或纯文本片段。每位顾问最多读取 512 KiB 候选文本，连同角色说明最多提交 32 KiB。也可以用 `brief` 指定单个普通文件的绝对路径，最多 64 KiB。两种来源只能选一种。请只放允许提供给模型的资料，避免存放凭据和其他私密文件。

每次咨询都读取站点默认模型和思考深度，各顾问与汇总共用这次选择。宿主没有默认模型服务时使用管家执行模型。每位顾问只收到问题和自己的材料，汇总调用收到问题、意见与缺席名单。

私聊绑定、待写内容、任务摘要和发送回执存放在 `stateDir/steward/inbox.sqlite`，附件存放在 `stateDir/steward/attachments`。未匹配附件默认 5 分钟后清理，已关联附件保留到解除该私聊绑定。解绑会阻止后续写入和原路通知，既有任务、回执和执行会话仍保留，已发送的消息无法撤回。暂停接入可设置 `steward.enabled` 为 `false` 并重载。保留原状态目录供恢复和核对。

## 状态与恢复

任务记录默认持久保存在 `$DSH_HOME/agent-dispatch/records`。发送方与执行方使用稳定消息、任务和请求身份。连接异常保留最近确认状态与错误，服务重启后对账原身份。取消请求与执行终态分别记录。原会话存在时，回调通过原生消息队列持久接收。原会话已删除、归档或其智能体尚未激活时，结果可通过状态查询，回报会保持待恢复状态。系统不会把迟到回报重定向给其它对话。

`completed` 表示执行结束，有待主管按验收标准核对结果。声明文件在执行方单独读取并生成 SHA-256 与字节数，单文件上限 64 MiB。总计不超过 256 KiB 的原始内容可随 A2A 产物返回，由发送方重新计算摘要。大文件返回设备生成的摘要，需要额外现场核验。文件内容与模型摘要均作为任务资料处理。

任务审阅中的「派发」读取同一服务的状态。拥有者还可访问 `/plugins/dsh-agent-dispatch/state` 获取近期派出与接收记录。老看板执行的精确远端任务 ID 保持可对账，已有历史仍由原账本保存。
