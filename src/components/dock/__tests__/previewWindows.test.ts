import { describe, expect, it } from 'vitest';
import {
  MAX_PREVIEW_WINDOWS,
  PREVIEW_MIN_HEIGHT,
  PREVIEW_MIN_WIDTH,
  PREVIEW_MARGIN,
  clampPreviewFrame,
  closePreview,
  dragPreviewFrame,
  fitPreviewFrame,
  focusPreview,
  lastIndexWhere,
  openPreview,
  type PreviewFrame,
} from '../previewWindows';

const host = { innerWidth: 1280, innerHeight: 800 };
const TITLE_AND_CHROME = 40 + 26;

/** 浮窗里图片区域的长宽比。 */
const contentRatio = (frame: { width: number; height: number }) =>
  (frame.width - 26) / (frame.height - TITLE_AND_CHROME);

describe('fitPreviewFrame', () => {
  it('按截图长宽比开窗：宽表格扁、竖图窄，都不超出视口 60%×75%', () => {
    const wide = fitPreviewFrame({ width: 1600, height: 400 }, host);
    const tall = fitPreviewFrame({ width: 500, height: 1000 }, host);
    expect(contentRatio(wide)).toBeCloseTo(4, 1);
    expect(contentRatio(tall)).toBeCloseTo(0.5, 1);
    for (const frame of [wide, tall]) {
      expect(frame.width).toBeLessThanOrEqual(host.innerWidth * 0.6);
      expect(frame.height).toBeLessThanOrEqual(host.innerHeight * 0.75);
    }
    expect(wide.width).toBeGreaterThan(tall.width);
    expect(wide.height).toBeLessThan(tall.height);
  });

  it('小截图最多放大两倍，极扁的公式保留最小尺寸', () => {
    const small = fitPreviewFrame({ width: 100, height: 100 }, host);
    expect(small.width - 26).toBeLessThanOrEqual(PREVIEW_MIN_WIDTH);
    expect(small.height - TITLE_AND_CHROME).toBe(200);
    const equation = fitPreviewFrame({ width: 2000, height: 60 }, host);
    expect(equation.height).toBe(PREVIEW_MIN_HEIGHT);
  });

  it('读不到尺寸时退回原来的默认大小，并依次错开但不跑出屏幕', () => {
    const fallback = fitPreviewFrame(null, host);
    expect(fallback).toMatchObject({ width: 768, height: 560 });
    const first = fitPreviewFrame({ width: 800, height: 600 }, host, 0);
    const second = fitPreviewFrame({ width: 800, height: 600 }, host, 1);
    expect(second.left - first.left).toBe(28);
    expect(second.top - first.top).toBe(28);
    const far = fitPreviewFrame({ width: 800, height: 600 }, { innerWidth: 400, innerHeight: 300 }, 7);
    expect(far.left + 80).toBeLessThanOrEqual(400);
    expect(far.top).toBeLessThanOrEqual(300 - 48);
  });
});

describe('preview window stack', () => {
  const win = (id: string) => ({ id });

  it('同时打开多个，重复打开同一张只提到最前面', () => {
    let list = [win('a'), win('b')];
    list = openPreview(list, win('c'));
    expect(list.map(item => item.id)).toEqual(['a', 'b', 'c']);
    list = openPreview(list, win('a'));
    expect(list.map(item => item.id)).toEqual(['b', 'c', 'a']);
    expect(focusPreview(list, 'a')).toBe(list);
    expect(closePreview(list, 'c').map(item => item.id)).toEqual(['b', 'a']);
  });

  it(`最多同时保留 ${MAX_PREVIEW_WINDOWS} 个，超出时关闭最早打开的`, () => {
    let list: { id: string }[] = [];
    for (let i = 0; i <= MAX_PREVIEW_WINDOWS; i += 1) list = openPreview(list, win(String(i)));
    expect(list).toHaveLength(MAX_PREVIEW_WINDOWS);
    expect(list[0].id).toBe('1');
    expect(lastIndexWhere(list, item => Number(item.id) < 3)).toBe(1);
    expect(lastIndexWhere(list, () => false)).toBe(-1);
  });
});

describe('完整可见的浮窗', () => {
  function expectInside(frame: PreviewFrame, viewport: typeof host) {
    expect(frame.left).toBeGreaterThanOrEqual(PREVIEW_MARGIN);
    expect(frame.top).toBeGreaterThanOrEqual(PREVIEW_MARGIN);
    expect(frame.left + frame.width).toBeLessThanOrEqual(viewport.innerWidth - PREVIEW_MARGIN);
    expect(frame.top + frame.height).toBeLessThanOrEqual(viewport.innerHeight - PREVIEW_MARGIN);
  }

  it.each([{ innerWidth: 320, innerHeight: 550 }, { innerWidth: 235, innerHeight: 180 }])(
    '侧栏 $innerWidth × $innerHeight 的每个层叠位置都留在视口内', viewport => {
      for (let i = 0; i <= MAX_PREVIEW_WINDOWS; i++) {
        for (const image of [null, { width: 500, height: 1000 }, { width: 1200, height: 100 }]) {
          expectInside(fitPreviewFrame(image, viewport, i, 'viewport'), viewport);
        }
      }
    },
  );

  it('拖动、从左上或右下调整大小、视口缩小时保留可用边界', () => {
    const start = { left: 100, top: 75, width: 500, height: 300 };
    expect(dragPreviewFrame(start, 'nw', -200, -200, host, 'viewport'))
      .toEqual({ left: 8, top: 8, width: 592, height: 367 });
    const small = dragPreviewFrame(start, 'nw', 500, 500, host, 'viewport');
    expect(small.width).toBe(PREVIEW_MIN_WIDTH);
    expect(small.height).toBe(PREVIEW_MIN_HEIGHT);
    expect(small.left + small.width).toBe(600);
    expect(small.top + small.height).toBe(375);
    for (const kind of ['move', 'se', 'sw', 'ne'] as const) {
      const frame = dragPreviewFrame(start, kind, 2000, 2000, host, 'viewport');
      expectInside(frame, host);
      const narrow = { innerWidth: 250, innerHeight: 185 };
      expectInside(clampPreviewFrame(frame, narrow, 'viewport'), narrow);
    }
    expect(dragPreviewFrame(start, 'move', -2000, 0, host, 'titlebar').left).toBe(80 - start.width);
  });
});
