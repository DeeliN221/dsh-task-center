import type { Project } from './steward-store.mjs';

export interface Candidate { id: string; title: string; project: string; question?: string }
export interface Choice { ids: string[]; prompt: string; expires: number; questions?: Record<string, string | undefined> }
export type Plan =
  | {kind: 'answer'; text: string}
  | {kind: 'consult'; projects: Project[]; prompt: string}
  | {kind: 'start'; project: Project; title: string; prompt: string}
  | {kind: 'query'; ids: string[]}
  | {kind: 'choose'; ids: string[]; prompt: string}
  | {kind: 'add'; id: string; prompt: string; question?: string; choice?: boolean}
  | {kind: 'accept' | 'resume' | 'discard'; id: string};

const start = /^(?:请|麻烦|帮我|给我|再|另外|另|顺便|也|还要|同时|一下|继续帮我)*(?:新建|交办|派发|比价|对比|比较|排查|检查|修复|制作|做|写|整理|调查|生成|开发|修改|实现|设计|测试|评估|调研|分析|输出|更新|优化|准备|核对|查一下|查查|处理|导出|审查|起草|改一下|审阅|翻译|部署|看看|查明|创建|梳理|汇总|统计|跟踪|跟进|完成)/;
const query = /进度|怎么样了|比到哪|到哪(?:里)?了|状态|做完(?:了)?吗|查(?:一下|看)?任务|任务列表|我的任务|有结果|任务链接|哪里看|^查询|^查 |^列表|还有什么任务/;
const update = /追加|补充|加上|加入|算上|包括|加个|再算|还要算|改成|换成|别忘|别漏|也要|再加|一并|计入|算进去|也考虑|加进去|再考虑|^继续|^答复|^回复|^回答|^补(?:算|上|三年| )|^把.+也/;
const advice = /建议|怎么选|怎么看|哪个好|哪个更|哪[个些款]产品|听听.{0,12}意见|请.{0,8}顾问|你觉得|请教|咨询|值不值得|值吗|划算吗|有必要吗|应该|如何|怎么办|怎么做/;
const ref = /#([0-9a-f]{8}(?:-[0-9a-f-]{28})?)(?![0-9a-f-])/i;
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** Keep lines of one specification together unless a new independent action starts. */
export function segments(text: string): string[] {
  const startsGoal = /^(?:\d+[.、)]\s*)?(?:请|帮我|给我|再|另|顺便|还要|同时|新建|交办|派发|比价|对比|比较|排查|修复|制作|写|整理|调查|生成|开发|设计|分析|输出|创建|统计|跟进|查询|追加|补充|月费|#)/;
  const parts: string[] = [];
  let from = 0;
  for (const match of text.matchAll(/[。！？；;\n][。！？；;\s]*|[，,]\s*(?=另|再|顺便|同时|还要)|(?=另外再|另外帮我|同时帮我)/g)) {
    const at = match.index + match[0].length;
    if (!startsGoal.test(text.slice(at))) continue;
    parts.push(text.slice(from, match.index));
    from = at;
  }
  parts.push(text.slice(from));
  return parts.map(part => part.trim().replace(/^\d+[.、)]\s*/, '')).filter(Boolean);
}

function ranked<T>(items: T[], score: (item: T) => number): T[] {
  let best = 0;
  const hits: T[] = [];
  for (const item of items) {
    const rank = score(item);
    if (!rank || rank < best) continue;
    if (rank > best) { hits.length = 0; best = rank; }
    hits.push(item);
  }
  return hits;
}
function matchProject(text: string, p: Project): number {
  return [p.name, ...p.keywords].reduce((score, word) => score + (normalize(text).includes(normalize(word)) ? word.length : 0), 0);
}
function matchTask(text: string, task: Candidate, projects: Project[]): number {
  const subject = normalize(text);
  const title = normalize(task.title);
  if (subject.includes(title)) return 10000 + title.length;
  if (subject.length >= 2 && title.includes(subject)) return 5000 + subject.length;
  const project = projects.find(p => p.name === task.project);
  let score = project ? matchProject(text, project) : 0;
  for (let i = 1; i < title.length; i++) if (subject.includes(title.slice(i - 1, i + 1))) score++;
  return score;
}
function immediate(text: string): string | undefined {
  const cost = /^(?:每月|月费|每个月|月租|一个月)\s*(\d{1,10})(?:\.(\d{1,2}))?(?:\s*(?:块钱?|元))?[，,\s]*(?:一|全|每)年(?:是|共|要|一共|合计)?多少(?:元|钱)?[？?。]?$/.exec(text);
  if (!cost) return;
  const cents = (Number(cost[1]) * 100 + Number((cost[2] ?? '').padEnd(2, '0'))) * 12;
  return `${(cents / 100).toLocaleString('zh-CN', {maximumFractionDigits: 2})} 元`;
}

/** Return undefined only for an ordinary chat that stays on its existing channel. */
export function plan(text: string, projects: Project[], tasks: Candidate[], choice?: Choice, replies?: string[]): Plan | undefined {
  const answer = immediate(text);
  if (answer) return {kind: 'answer', text: answer};
  const reference = ref.exec(text)?.[1]?.toLowerCase();
  const explicit = !!reference || !!replies;
  const content = text.replace(ref, '').trim();
  const lookup = query.test(content);
  const create = start.test(content) && !lookup;
  const append = !create && update.test(content);
  const old = choice && choice.expires > Date.now() && !create && !lookup && !append ? choice : undefined;
  const eligible = old ? tasks.filter(t => old.ids.includes(t.id)) : tasks;
  const index = /^第?([一二三四五六七八九1-9])(?:个|项|份)?[。！]?$/.exec(content)?.[1];
  const selected = index && old ? old.ids[(Number(index) || ' 一二三四五六七八九'.indexOf(index)) - 1] : undefined;
  let hits = reference ? tasks.filter(t => t.id.startsWith(reference)) : replies ? tasks.filter(t => replies.includes(t.id))
    : selected ? eligible.filter(t => t.id === selected) : ranked(eligible, t => matchTask(content, t, projects));
  const unavailable: Plan = {kind: 'answer', text: '没有找到可操作的任务，请用「我的任务」核对编号。'};
  if (reference && hits.length !== 1) return unavailable;
  if (explicit && !hits.length || reference && replies && hits.some(t => !replies.includes(t.id))) return unavailable;
  if (content.includes('#') && (explicit || append || lookup)) return unavailable;
  if (lookup || reference && !content && !old) {
    const list = /^(?:查询|查看|列出)?(?:一下)?(?:我的)?(?:全部|所有)?任务(?:列表|状态|进度)?[？?。]?$|^列表$/.test(content);
    return {kind: 'query', ids: (!explicit && list ? tasks : hits).map(t => t.id)};
  }
  if (explicit && hits.length === 1) {
    const id = hits[0].id;
    if (/^(?:验收通过|确认验收|已验收)$/.test(content)) return {kind: 'accept', id};
    if (content === '仍然追加') return {kind: 'resume', id};
    if (content === '放弃补充') return {kind: 'discard', id};
  }
  if (old && hits.length === 1 && old.ids.includes(hits[0].id) && (selected || reference && !content ||
      !explicit && content.length >= 2 && !advice.test(content) && !/[？?]/.test(content) && normalize(hits[0].title).includes(normalize(content)))) {
    const id = hits[0].id;
    return {kind: 'add', id, prompt: old.prompt, choice: true, question: old.questions?.[id]};
  }
  const decision = /^(?:答复|回答|回复|不能等|可以等|不用等|选择|选[甲乙丙AB]|同意|不同意|不可以|可以[。！]?$|是的|不是[。！]?$|不需要|需要[。！]?$)/.test(content);
  if (decision && !explicit) hits = (hits.length ? hits : tasks).filter(t => t.question);
  if (decision && !hits.length && tasks.length) return {kind: 'answer', text: '当前没有匹配的待答问题，请查看原会话。'};
  const matches = projects.filter(p => matchProject(text, p));
  if (append || explicit || decision && hits.length) {
    if (!explicit && !decision && matches.length) hits = hits.filter(t => matches.some(p => p.name === t.project));
    if (!hits.length && !explicit && !decision && !matches.length && /那(?:份|个|件)|这(?:份|个|件)|^(?:再算|再加|加上|补充|补三年|追加|还要算|也要|继续)/.test(content)) hits = tasks;
    if (!hits.length) return unavailable;
    if (hits.length > 1) return {kind: 'choose', ids: hits.map(t => t.id), prompt: content};
    const target = hits[0];
    if (decision && !target.question) return {kind: 'answer', text: '当前没有待答问题，请查看原会话。'};
    return {kind: 'add', id: target.id, prompt: content, question: target.question};
  }
  if (advice.test(content) && !/^(?:交办|新建|派发)/.test(content)) {
    if (matches.some(p => p.advisors.length)) return {kind: 'consult', projects: matches, prompt: content};
    return;
  }
  if (!create && !/^(?:在|到).+项目(?:中|里)?/.test(text) && !/(?:这[二两三四五六七八九2-9]?张(?:图|照片|截图)|图片里|附件中|根据附件|根据截图).*(?:对比|排查|整理|制作|检查|分析)/.test(text)) return;
  const candidates = ranked(matches, p => matchProject(text, p));
  if (candidates.length !== 1) return {kind: 'answer', text: '尚未派发。请注明一个已授权的项目名称。'};
  const project = candidates[0];
  const title = content.replace(/^(?:请|帮我|麻烦|给我|再|另外|另|同时|顺便|新建任务|交办|派发|[ ：:])+/, '').split(/[，,。；;\n]/)[0].slice(0, 30);
  return {kind: 'start', project, title: title || project.name, prompt: content};
}
