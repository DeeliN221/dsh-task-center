import {readFile, realpath} from 'node:fs/promises';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import type {ResolvedTaskNotesConfig} from './index.mjs';
import {parseNote} from './protocol.mjs';

/**
 * Read the current Markdown body for a card linked by TaskNotes.
 * @param config - the vault and link ledger locations.
 * @param taskId - the card that is about to run.
 * @returns the note body, or undefined for an unlinked card.
 */
export async function readScheduledNotePrompt(
  config: Pick<ResolvedTaskNotesConfig, 'vaultPath' | 'linksPath'>,
  taskId: string,
): Promise<string | undefined> {
  let linksText: string;
  try {
    linksText = await readFile(config.linksPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('无法读取 TaskNotes 卡片关联。', {cause: error});
  }
  const links: {notes?: Record<string, {cardId?: string; path?: string}>} = JSON.parse(linksText);
  if (typeof links?.notes !== 'object' || links.notes === null) throw new Error('TaskNotes 卡片关联格式无效。');
  const entry = Object.values(links.notes).find(link => link?.cardId === taskId);
  if (entry === undefined) return undefined;
  const path = entry.path;
  if (typeof path !== 'string' || isAbsolute(path) || !path.endsWith('.md') || config.vaultPath === '') {
    throw new Error('TaskNotes 卡片未关联有效的库内笔记路径。');
  }
  let text: string;
  try {
    const root = await realpath(config.vaultPath);
    const note = await realpath(resolve(root, path));
    const fromRoot = relative(root, note);
    if (fromRoot === '' || fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
      throw new Error('TaskNotes 笔记路径超出笔记库。');
    }
    text = await readFile(note, 'utf8');
  } catch (error) {
    throw new Error(`无法读取 TaskNotes 笔记 ${path}。请检查笔记位置与读取权限。`, {cause: error});
  }
  const parsed = parseNote(text);
  if (!parsed.hasFrontmatter || parsed.body.trim() === '') {
    throw new Error(`TaskNotes 笔记 ${path} 缺少有效的属性区或正文。`);
  }
  return parsed.body;
}
