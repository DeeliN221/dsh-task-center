// Native locale dictionaries. Chinese keys keep source text auditable.
/** English dictionary; every key is the Chinese source string. */
export const english: Record<string, string> = {
"页面操作":"Page actions",
"任务列表操作":"Task list actions",
"等待执行":"Waiting",
"安排中":"Arranging",
"次数用完":"Run limit reached",
"标识详情":"Identifiers",
"结果摘要":"Result summary",
"详情 / 追加":"Details / follow up",
"设备状态":"Device status",
"在线（列表超时）":"Online (session list timed out)",
"认证失败":"Authentication failed",
"会话列表不可用":"Session list unavailable",
"已选择":"Selected",
"派发任务":"Dispatch task",
"回报会话":"Report session",
"请先从侧栏打开主管会话，以接收回报。":"Open a supervisor session from the sidebar to receive reports.",
"发送要求":"Send request",
"命令与参数（JSON 数组）":"Command and arguments (JSON array)",
"首项为可执行文件，后续为参数；shell 脚本请填写文件路径。":"The first item is the executable, followed by arguments. For shell scripts, enter the file path.",
"{0} 个脚本":"{0} scripts",
"{0}：{1}":"{0}: {1}",
"{0} 个任务":"{0} tasks","{0} 前":"{0} ago",
'任务详情':'Task details','最后回答':'Last reply','文件预览':'File preview','关闭':'Close','描述':'Description','重跑':'Run again','未记录结论':'No result recorded','执行':'Run','追加':'Follow up','模型':'Model','权限':'Permission','推理强度':'Reasoning effort','工作区':'Workspace','标签':'Tags','执行记录':'Executions','结论':'Result','验收':'Verification','验收未启用':'Verification off','验收通过':'Verified','验收未通过':'Not verified','已归档任务只读':'Archived tasks are read-only','已提交执行请求':'Run requested','显示已归档':'Show archived','隐藏已归档':'Hide archived','暂无任务':'No tasks yet','设备与会话':'Devices and sessions','通知与记录':'Notifications and records',

'AI 任务':'AI tasks','设备执行':'Device execution','定时脚本':'Scheduled scripts','执行中':'Running','已排队':'Queued','待办':'To do','待规划':'Backlog','已完成':'Completed','失败':'Failed','已取消':'Cancelled','等待恢复':'Waiting for recovery','待发送':'Pending delivery','已送达':'Delivered','已接收':'Accepted','跟踪中':'Tracking','等待本次执行结束':'Waiting for the current run','重试中':'Retrying','待确认':'Unconfirmed','未关联':'Not linked','空闲':'Idle','已暂停':'Paused','正在安排':'Arranging','已安排':'Dispatched','未知':'Unknown',
'服务器返回了无法读取的数据':'The server returned unreadable data.','登录状态已失效或没有权限，请重新登录':'Your session expired or access was denied. Sign in again.','此功能尚未就绪，请检查任务中心插件':'This feature is unavailable. Check the task center plugin.','请求已取消或超时；执行请求可能已接收，请先刷新状态或重试同一请求':'The request was cancelled or timed out. It may have been accepted; refresh status or retry the same request.','请求超时；正在显示上次收到的数据。':'The request timed out. Showing the last received data.','分页':'Pagination','上一页':'Previous','下一页':'Next','收起':'Close','详情':'Details','当前宿主未提供看板导航，请检查布局插件':'Board navigation is unavailable. Check the layout plugin.','会话标识无效':'Invalid session ID.','当前宿主未提供会话导航':'Session navigation is unavailable.','暂无记录':'No records','正在读取…':'Loading…','操作已完成':'Operation completed','重试同一请求':'Retry the same request',
'任务':'Task','状态':'Status','任务状态':'Task status','打开完整看板':'Open full task board','个任务':'tasks','进行中':'In progress','最近执行':'Latest execution','操作':'Actions','查看结果摘要':'View result summary','执行详情 / 追加要求':'Execution details / follow up','打开看板':'Open board','执行会话':'Execution session','追加要求':'Follow-up request','尚无 AI 任务。打开任务看板创建第一个任务。':'No AI tasks yet. Open the task board to create one.','在任务看板中创建任务、执行或暂停任务、追加要求，并查看执行结果与历史。':'Create, run or pause tasks, add follow-up requests, and view results and history in the task board.','打开任务看板':'Open task board','刷新概览':'Refresh overview','消息':'Message','此页没有文本消息。':'No text messages on this page.',
'请先选择设备。':'Select a device first.','请先选择执行会话。':'Select an execution session first.','请先从侧栏打开一个主管会话，再回到任务中心。':'Open a supervisor session from the sidebar, then return to the task center.','请填写设备允许的绝对工作目录。':'Enter an allowed absolute working directory on the device.','请填写任务或追加要求。':'Enter a task or follow-up request.','会话已创建。填写要求后点击发送任务。':'Session created. Enter your request, then send the task.','要求已提交，请在执行状态中查看进展。':'Request submitted. Check execution status for progress.','已请求暂停当前执行。':'Requested cancellation of the current run.','结果已读取。':'Results loaded.','请先从侧栏打开一个主管会话。':'Open a supervisor session from the sidebar first.','请填写追加要求。':'Enter a follow-up request.','追加要求已登记；运行中的任务会在当前执行结束后继续。':'Follow-up registered. Running tasks continue after the current run finishes.',
'刷新状态':'Refresh status','在线':'Online','离线':'Offline','状态待确认':'Status unconfirmed','选择设备':'Select device','发送任务 / 追加要求':'Send task / follow up','先从侧栏打开一个主管会话，即可接收执行回报。':'Open a supervisor session from the sidebar to receive execution reports.','设备':'Device','请选择设备':'Select a device','选择已有会话，或下方新建':'Select a session or create one below',' · 执行中':' · Running','新会话工作目录':'New session working directory',' 或 ':' or ','设备允许的绝对路径':'Allowed absolute path on the device','任务内容 / 追加要求':'Task / follow-up request','描述要执行的任务，或向选中会话补充要求…':'Describe a task or add a request to the selected session…','新建执行会话':'Create execution session','暂停执行':'Pause execution','查看结果':'View results','执行结果':'Execution results','要求':'Request','提交追加要求':'Submit follow-up','取消':'Cancel','任务与结果':'Tasks and results','已选择该任务的执行会话，可在上方追加要求、暂停执行或查看结果。':'Execution session selected. Add requests, pause execution or view results above.',
'本机会话':'Local sessions','会话数据已过期；当前状态待确认。':'Session data is stale; current status is unknown.','最近采样：':'Last observed:','会话':'Session','追加要求记录':'Follow-up history','已请求重试通知，请刷新查看送达状态。':'Notification retry requested. Refresh to check delivery.','通知送达记录':'Notification delivery','已启用':'Enabled','未就绪':'Not ready','未配置':'Not configured','会话回报':'Session report','用户通知':'User notification','重试待送达通知':'Retry pending notifications','重试会话回报':'Retry session report','重试用户通知':'Retry user notification',
'脚本 ID 需为 1–80 位字母、数字、点、横线或下划线。':'Script ID must contain 1–80 letters, digits, dots, hyphens or underscores.','command 必须是合法 JSON 字符串数组，例如 ["python3", "script.py"]。':'command must be a valid JSON string array, e.g. ["python3", "script.py"].','command 必须是非空 argv 字符串数组。':'command must be a nonempty argv string array.','cron 需要五段：分 时 日 月 星期。':'cron requires five fields: minute hour day month weekday.','请输入有效 IANA 时区，例如 Asia/Shanghai。':'Enter a valid IANA time zone, e.g. Asia/Shanghai.','请填写时区。':'Enter a time zone.','超时秒数必须是 1–86400 的整数。':'Timeout must be an integer between 1 and 86400 seconds.','工作目录须为绝对路径，或留空使用默认目录。':'Use an absolute working directory, or leave blank for the default.','脚本已保存':'Script saved','编辑脚本':'Edit script','创建脚本':'Create script','脚本 ID':'Script ID','名称':'Name','cron（分 时 日 月 星期）':'cron (minute hour day month weekday)','时区':'Time zone','工作目录（可留空）':'Working directory (optional)','超时（秒）':'Timeout (seconds)','保存后启用定时调度':'Enable scheduling after saving','默认先保存为停用。命令按 argv 执行；请填写可执行文件与参数，shell 脚本请使用脚本文件路径。':'New scripts are disabled by default. Commands use argv; enter the executable and arguments. For shell scripts, use the script file path.','保存中…':'Saving…','保存脚本':'Save script','运行请求已提交，请刷新查看结果。':'Run requested. Refresh to view results.','脚本已启用':'Script enabled','脚本已停用':'Script disabled','刷新':'Refresh','脚本':'Script','计划':'Schedule','执行时间':'Execution time','系统管理':'System managed','次数已用完':'Run limit reached','已停用':'Disabled','停用':'Disable','启用':'Enable','运行一次':'Run once','一次性脚本保留原计划；此简易编辑器仅编辑 cron 脚本':'One-time scripts retain their schedule. This editor supports cron scripts only.','等待后端提供可编辑命令':'Waiting for an editable command from the server','编辑':'Edit','结果':'Results','尚未创建定时脚本。':'No scheduled scripts yet.','筛选脚本结果':'Filter script results','全部脚本':'All scripts','开始 / 结束':'Start / end','输出':'Output','超时':'Timed out','查看输出':'View output','无标准输出':'No standard output',
'已新建会话并预填续聊指令（未发送）。':'Created a session with a continuation draft (not sent).','新建会话并预填续聊指令，不会自动发送':'Create a session with a continuation draft; it will not be sent automatically','新建会话继续':'Continue in a new session','任务中心':'Task center','AI 任务、设备执行和定时脚本':'AI tasks, device execution and scheduled scripts','返回对话':'Back to conversation',
'请求失败（HTTP {0}）':'Request failed (HTTP {0})','第 {0} / {1} 页 · 共 {2} 条':'Page {0} of {1} · {2} records','{0} 个会话':'{0} sessions','回报到当前主管会话：{0}':'Report to the current supervisor session: {0}','追加要求：{0}':'Follow-up: {0}','自动跟踪：{0} · 用户推送：{1}':'Automatic tracking: {0} · User push: {1}','下次：{0}':'Next: {0}','上次：{0}':'Last: {0}','退出码 {0}':'Exit code {0}','新建会话失败：{0}':'Unable to create a session: {0}','此页暂时无法显示：{0}':'This page is unavailable: {0}'
};

// scheduled view (2026-11-30)
Object.assign(english, {
'定时任务':'Scheduled tasks','视图':'View','日更':'Daily','周更':'Weekly','月更':'Monthly','监测':'Monitor','自定义':'Custom',
'已暂停调度':'Schedule paused','未排期':'Not scheduled','今天':'Today','明天':'Tomorrow','后天':'In two days',
'上次失败':'Last run failed','上次静默':'Last run silent','上次成功':'Last run succeeded','未跑过':'Never run',
'暂停':'Pause','暂停调度':'Pause schedule','启用调度':'Enable schedule','查看全文':'View full text','查看':'View','静默':'Silent',
'立即运行':'Run now','确认运行':'Confirm run','复用一个会话':'Reuse one session','每轮独立会话':'Fresh session each run',
'一次性计划':'One-shot schedule','cron：{0}':'cron: {0}','正在读取本轮结果…':'Loading this run’s result…',
'本轮没有可读文本。':'No readable text for this run.','还没有执行记录。':'No executions yet.','打开会话':'Open session',
'复制':'Copy','已复制':'Copied','脚注':'Footnotes','今天还会跑':'Later today','{0} 项':'{0} items',
'{0} 个计划 · {1} 个暂停':'{0} schedules · {1} paused','按周期筛选':'Filter by cadence','全部':'All',
'成功':'Succeeded','无文本':'No text','不影响调度':'Does not affect scheduling','等待':'Waiting','会话由策略引擎管理（复用/轮换）':'Session policy managed by the scheduler (reuse/rotate)','本轮没有新增内容（[SILENT]），按策略已归档。':'No new content this run ([SILENT]); archived by policy.','立即运行这个任务？':'Run this task now?','会消耗模型额度；跑完后结果回到这里，不会新建侧栏会话。':'This uses model quota. The result returns here; no new sidebar session is created.','还没有定时任务。':'No scheduled tasks yet.','本轮结果全文':'Full result text','已提交运行请求':'Run requested','已启用调度':'Schedule enabled','没有已暂停的计划':'No paused schedules','当前筛选没有计划':'No schedules match this filter','{0}：自动调度':'{0}: automatic schedule','完整结果读取失败（{0}），以下是摘要。':'Could not load the full result ({0}); showing the summary.','已逾期':'Overdue','调度已结束':'Schedule ended','已结束':'Ended','已暂停后续调度；当前这轮仍会继续。':'Future runs paused; this run continues.','已跳过':'Skipped','计划已结束':'Schedule ended','上次触发被跳过':'Last trigger was skipped','当前这轮仍在运行':'This run is still running','执行失败：{0}':'Run failed: {0}','摘要已截断，仅显示后 {0} 字。':'Summary truncated; showing the last {0} characters.','下次 {0}':'Next {0}','调度错误：{0}':'Scheduler error: {0}','筛选任务':'Filter tasks','包含文字':'Include text','排除文字':'Exclude text','标签':'Labels','应用':'Apply','清除':'Clear','包含':'Include','排除':'Exclude','不筛选':'No filter','没有符合筛选条件的任务':'No tasks match the filter.','没有标签':'No labels','点击标签切换：包含 / 排除 / 不筛选':'Click a label to cycle include / exclude / off.','按标签筛选':'Filter by label','复用':'Reuse','独立':'Independent','策略':'Policy','跳过':'Skipped','全文':'Full text','{0} 个计划{1}':'{0} schedules{1}',
});

export const dictionaries: {zh: Record<string, string>; en: Record<string, string>}={zh:Object.fromEntries(Object.keys(english).map(key=>[key,key])),en:english};
export function translate(locale: string, key: string, values: ReadonlyArray<string | number | null | undefined> = []): string {
  const value=(String(locale).toLowerCase().startsWith('zh')?dictionaries.zh:english)[key]??key;
  return value.replace(/\{(\d+)\}/g,(_,index)=>String(values[index]??''));
}
