import { expect, it } from 'vitest';
import type { CompanionPinItem } from '../protocol';
import { mergeStoredPins, needsPdfRecrop, readStoredPins, serializePins, stripPinForStorage } from '../sidepanel/pinStorage';

const pin = (id: string, extra: Partial<CompanionPinItem> = {}): CompanionPinItem => ({
  id, kind: 'figure', source: 'dom', title: id, pinnedAt: 100, ...extra,
});

it('只保存元数据：去掉 PDF 裁切图和框选截图，保留网页原图地址', () => {
  const stored = stripPinForStorage(pin('a', {
    source: 'pdf', imageUrl: 'data:image/png;base64,AAAA', originalImageUrl: 'blob:x', cropRect: { x: 0, y: 0, width: 1, height: 1 },
  }));
  expect(stored.imageUrl).toBeUndefined();
  expect(stored.originalImageUrl).toBeUndefined();
  expect(stored.cropRect).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  expect(stripPinForStorage(pin('b', { imageUrl: 'https://arxiv.org/x1.png' })).imageUrl).toBe('https://arxiv.org/x1.png');
});

it('按论文保存，清空的论文移除，超过上限时淘汰最久未用的论文', () => {
  let stored = serializePins({ 'p1': [pin('a')], 'p2': [pin('b')] }, {}, 1000, 2);
  expect(Object.keys(stored).sort()).toEqual(['p1', 'p2']);
  // 新论文以最近一次钉选时间计。
  expect(stored.p1.updatedAt).toBe(100);

  stored = serializePins({ 'p1': [pin('a')], 'p2': [pin('b'), pin('c')] }, stored, 2000, 2);
  expect(stored.p2.updatedAt).toBe(2000);
  expect(stored.p1.updatedAt).toBe(100);

  stored = serializePins({ 'p3': [pin('d', { pinnedAt: 3000 })] }, stored, 3000, 2);
  expect(Object.keys(stored).sort()).toEqual(['p2', 'p3']);

  // 已被淘汰的论文仍留在内存里时，不会因为再次保存而挤掉更新的论文。
  stored = serializePins({ 'p1': [pin('a')], 'p2': [pin('b'), pin('c')], 'p3': [pin('d', { pinnedAt: 3000 })] }, stored, 4000, 2);
  expect(Object.keys(stored).sort()).toEqual(['p2', 'p3']);

  stored = serializePins({ 'p2': [] }, stored, 5000, 2);
  expect(Object.keys(stored)).toEqual(['p3']);
});

it('读取时丢弃损坏的记录，并把侧栏打开前钉入的条目排在前面且不重复', () => {
  const stored = readStoredPins({
    good: { updatedAt: 1, items: [pin('a'), pin('b'), { title: 'no id' }] },
    broken: { items: 'nope' },
    empty: { updatedAt: 2, items: [] },
  });
  expect(Object.keys(stored)).toEqual(['good']);
  expect(stored.good.items.map(item => item.id)).toEqual(['a', 'b']);
  const merged = mergeStoredPins(stored, { good: [pin('c'), pin('a')], other: [pin('x')] });
  expect(merged.good.map(item => item.id)).toEqual(['c', 'a', 'b']);
  expect(merged.other.map(item => item.id)).toEqual(['x']);
  expect(readStoredPins(null)).toEqual({});
});

it('只有缺少预览图的 PDF 图表需要重新裁切', () => {
  const rect = { x: 0, y: 0, width: 0.5, height: 0.5 };
  expect(needsPdfRecrop(pin('a', { source: 'pdf', cropRect: rect, pageNumber: 2 }))).toBe(true);
  expect(needsPdfRecrop(pin('a', { source: 'pdf', cropRect: rect, pageNumber: 2, imageUrl: 'data:x' }))).toBe(false);
  expect(needsPdfRecrop(pin('a', { source: 'snip', cropRect: rect, pageNumber: 2 }))).toBe(false);
  expect(needsPdfRecrop(pin('a', { source: 'dom' }))).toBe(false);
});
