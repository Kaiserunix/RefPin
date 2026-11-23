// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { PaperAsset } from '../../../types/paper';
import { usePreviewWindows } from '../usePreviewWindows';
import * as frames from '../previewWindows';

it('阅读器和独立钉板按各自宿主置顶、响应 Esc，换论文时丢弃仍在加载的图片', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const iframe = document.createElement('iframe');
  document.body.append(container, iframe);
  const child = iframe.contentWindow!;
  const root = createRoot(container);
  let manager: ReturnType<typeof usePreviewWindows>;
  function Reader({ popoutWindow }: { popoutWindow: Window | null }) {
    manager = usePreviewWindows({ popoutWindow, mainHandlesEscape: true });
    return createElement('div', null, manager.windows);
  }
  const size = vi.spyOn(frames, 'loadImageSize').mockResolvedValue({ width: 600, height: 200 });
  const enlarge = (id: string, fromDock = false) => manager.openPreviewWindow({
    key: id, kind: 'figure', label: id, pageNumber: 1, imageUrl: '/figure.png',
  } as PaperAsset, fromDock);
  const labels = (host: Window) => [...host.document.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .sort((a, b) => +a.style.zIndex - +b.style.zIndex).map(el => el.getAttribute('aria-label'));
  try {
    await act(async () => root.render(createElement(Reader, { popoutWindow: child })));
    await act(async () => { await enlarge('a'); await enlarge('b', true); await enlarge('c', true); });
    await act(async () => { await enlarge('b'); });
    expect(labels(window)).toEqual(['a']);
    expect(labels(child)).toEqual(['c', 'b']);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(labels(window)).toEqual(['a']); // 主窗口仍由 App 的快捷键入口处理。
    await act(async () => { manager.closeTopPreview(); });
    expect(labels(window)).toEqual([]);
    expect(labels(child)).toEqual(['c', 'b']);
    await act(async () => { child.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(labels(child)).toEqual(['c']);
    await act(async () => root.render(createElement(Reader, { popoutWindow: null })));
    expect(labels(window)).toEqual(['c']);
    expect(labels(child)).toEqual([]);

    let finish!: (value: null) => void;
    size.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => {
      const pending = enlarge('pending');
      manager.clearPreviews();
      finish(null);
      await pending;
    });
    expect(labels(window)).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    iframe.remove();
    container.remove();
    size.mockRestore();
    vi.unstubAllGlobals();
  }
});
