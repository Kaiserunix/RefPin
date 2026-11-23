import type { CompanionPinItem } from '../protocol';

/** 侧栏钉板按论文地址保存在 chrome.storage.local，关闭侧栏或重启浏览器后仍在。 */
export const PIN_STORAGE_KEY = 'refpin.sidepanel.pins.v1';
/** 只保留最近使用的若干篇论文，避免长期占用扩展存储配额。 */
export const MAX_STORED_DOCS = 40;

export interface StoredPinDoc {
  updatedAt: number;
  items: CompanionPinItem[];
}
export type StoredPins = Record<string, StoredPinDoc>;

const isInlineImage = (url?: string) => !!url && /^(?:data|blob):/i.test(url);

/** 与网页阅读器一致：钉板只存元数据。PDF 裁切图和框选截图都不写入存储。 */
export function stripPinForStorage(item: CompanionPinItem): CompanionPinItem {
  const copy = { ...item };
  if (isInlineImage(copy.imageUrl)) delete copy.imageUrl;
  if (isInlineImage(copy.originalImageUrl)) delete copy.originalImageUrl;
  return copy;
}

/** 合并本次内存中的钉板和已存记录：有变化的论文更新时间，没有钉选的论文移除，超出上限时淘汰最久未用的。 */
export function serializePins(
  pinsByDoc: Record<string, CompanionPinItem[]>,
  previous: StoredPins,
  now = Date.now(),
  maxDocs = MAX_STORED_DOCS,
): StoredPins {
  const next: StoredPins = { ...previous };
  for (const [docKey, items] of Object.entries(pinsByDoc)) {
    if (!items.length) { delete next[docKey]; continue; }
    const stripped = items.map(stripPinForStorage);
    const before = previous[docKey];
    // 新出现的论文按最近一次钉选时间计，避免被淘汰的旧论文在下次保存时又被当成最新。
    const updatedAt = !before
      ? Math.max(0, ...stripped.map(item => item.pinnedAt || 0)) || now
      : JSON.stringify(before.items) !== JSON.stringify(stripped) ? now : before.updatedAt;
    next[docKey] = { updatedAt, items: stripped };
  }
  return Object.fromEntries(Object.entries(next)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, maxDocs));
}

export function readStoredPins(raw: unknown): StoredPins {
  if (!raw || typeof raw !== 'object') return {};
  const out: StoredPins = {};
  for (const [docKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const doc = value as Partial<StoredPinDoc> | null;
    if (!doc || !Array.isArray(doc.items)) continue;
    const items = doc.items.filter((item): item is CompanionPinItem =>
      !!item && typeof item === 'object' && typeof (item as CompanionPinItem).id === 'string');
    if (items.length) out[docKey] = { updatedAt: Number(doc.updatedAt) || 0, items };
  }
  return out;
}

/** 载入时，侧栏打开前就已钉入的条目排在前面，已存在的不重复。 */
export function mergeStoredPins(
  stored: StoredPins,
  current: Record<string, CompanionPinItem[]>,
): Record<string, CompanionPinItem[]> {
  const merged: Record<string, CompanionPinItem[]> = {};
  for (const [docKey, doc] of Object.entries(stored)) merged[docKey] = doc.items;
  for (const [docKey, items] of Object.entries(current)) {
    const saved = merged[docKey] ?? [];
    merged[docKey] = [...items, ...saved.filter(item => !items.some(entry => entry.id === item.id))];
  }
  return merged;
}

/** 需要用 PDF 重新裁切预览图的钉选：来自 PDF、有坐标、但图片没有保存。 */
export function needsPdfRecrop(item: CompanionPinItem) {
  return item.source === 'pdf' && !item.imageUrl && !!item.cropRect && !!item.pageNumber && !item.reference;
}
