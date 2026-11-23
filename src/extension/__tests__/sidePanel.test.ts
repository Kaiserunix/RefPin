// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { extractDomPaper } from '../domPaperParser';
import { SidePanelApp } from '../sidepanel/SidePanelApp';
import { useReaderStore } from '../../store/useReaderStore';
import * as frames from '../../components/dock/previewWindows';

vi.mock('../../engine/pdfLoader', () => ({ loadPdfDocument: vi.fn() }));

it('窄侧栏中同名卡片分别开窗，同一卡片置顶，Esc 只关闭最上面一个', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerWidth', 310);
  vi.stubGlobal('innerHeight', 580);
  const size = vi.spyOn(frames, 'loadImageSize').mockResolvedValue({ width: 600, height: 200 });
  const payload = {
    ...extractDomPaper(true).payload, title: 'Paper', isAcademicPage: true,
    assets: Array.from({ length: frames.MAX_PREVIEW_WINDOWS + 1 }, (_, i) => ({
      key: 'fig-' + i, label: 'Same title', caption: 'Caption ' + i,
      kind: 'figure', source: 'dom', imageUrl: '/image-' + i + '.png',
    })),
  };
  const tab = { id: 3, windowId: 1, active: true, url: 'https://arxiv.org/html/1706.03762' };
  const listeners = { addListener: vi.fn(), removeListener: vi.fn() };
  vi.stubGlobal('chrome', {
    tabs: { query: async () => [tab], sendMessage: async () => ({ ok: true, payload }),
      onActivated: listeners, onUpdated: listeners },
    runtime: { getURL: (path: string) => 'chrome-extension://refpin/' + path, onMessage: listeners },
    storage: { local: { get: async () => ({}) }, session: { get: async () => ({}) } },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const windows = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .sort((a, b) => +a.style.zIndex - +b.style.zIndex);
  const click = (el: HTMLElement) => act(async () => el.click());
  try {
    await act(async () => root.render(createElement(SidePanelApp)));
    const cards = container.querySelectorAll<HTMLImageElement>('img[alt="Same title"]');
    await click(cards[0]);
    await click(cards[1]);
    const [first, second] = windows();
    expect(first.querySelector('img')!.src).not.toBe(second.querySelector('img')!.src);
    expect(first.style.top).not.toBe(second.style.top);
    await click(cards[0]);
    expect(windows()).toEqual([second, first]);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(windows()).toEqual([second]);
    for (const card of cards) await click(card);
    expect(windows()).toHaveLength(frames.MAX_PREVIEW_WINDOWS);
    for (const el of windows()) {
      const left = parseFloat(el.style.left), top = parseFloat(el.style.top);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + parseFloat(el.style.width)).toBeLessThanOrEqual(window.innerWidth);
      expect(top + parseFloat(el.style.height)).toBeLessThanOrEqual(window.innerHeight);
    }
  } finally {
    await act(async () => root.unmount());
    container.remove();
    size.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('navigates and exports an HTML paper in the companion, with enrichment off by default', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = `<article class="ltx_document">
    <h2 id="intro">1 Introduction</h2><p id="def">Multi-Head Attention (MHA).</p>
    <figure id="alg"><figcaption>Algorithm 2: Rank candidates</figcaption></figure>
    <p><a href="#alg" id="cite">Algorithm 2</a></p>
    <ol id="references"><li id="r1">[1] A. Author. Model training. 2024.</li></ol></article>`;
  const payload = extractDomPaper().payload;
  const pdfUrl = 'https://arxiv.org/pdf/1706.03762';
  const tab = { id: 6, windowId: 1, active: true, url: 'https://arxiv.org/html/1706.03762', title: 'Paper' };
  const sendMessage = vi.fn(async (_id: number, request: { type: string }) =>
    request.type === 'REFPIN_EXTRACT_DOM' ? { ok: true, payload: { ...payload, title: 'Paper', pdfUrl } } : { ok: true });
  const create = vi.fn(), listeners = { addListener: vi.fn(), removeListener: vi.fn() };
  vi.stubGlobal('chrome', {
    tabs: { query: async () => [tab], create, sendMessage, onActivated: listeners, onUpdated: listeners },
    runtime: { getURL: (path: string) => 'chrome-extension://refpin/' + path, onMessage: listeners },
    storage: { local: { get: async () => ({}) }, session: { get: async () => ({}) } },
  });
  const fetch = vi.fn(), writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('fetch', fetch);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const container = document.createElement('div');
  document.body.replaceChildren(container);
  const root = createRoot(container);
  function button(label: string) {
    const match = [...container.querySelectorAll('button')].find(el => el.textContent?.trim() === label || el.title === label);
    expect(match, label).toBeDefined();
    return match!;
  }
  async function click(el: HTMLElement) { await act(async () => el.click()); }
  try {
    await act(async () => root.render(createElement(SidePanelApp)));
    await click(button('Full Reader'));
    const target = new URL(create.mock.calls[0][0].url);
    expect(target.searchParams.get('url')).toBe(pdfUrl);
    expect(target.searchParams.get('title')).toBe('Paper');
    await click(button('Mention 1, Algorithm 2'));
    expect(sendMessage).toHaveBeenCalledWith(6, { type: 'REFPIN_SCROLL_TO_ANCHOR', anchorId: 'cite' });
    const algorithmCard = [...container.querySelectorAll('button')].find(el => el.textContent?.trim() === 'Pin'
      && el.closest('div.shadow-paper')?.textContent?.includes('Rank candidates'));
    await click(algorithmCard!);
    await click(button('Pins1'));
    expect(container.textContent).toContain('Rank candidates');
    // Clearing is undoable from the toast.
    await click(button('Clear all pins'));
    expect(container.textContent).not.toContain('Rank candidates');
    await click(button('Undo'));
    expect(container.textContent).toContain('Rank candidates');
    await click(button('Mention 1, Algorithm 2'));
    await click(button('Outline1'));
    await click(button('1 Introduction'));
    expect(sendMessage).toHaveBeenCalledWith(6, { type: 'REFPIN_SCROLL_TO_ANCHOR', anchorId: 'intro' });
    await click(button('Glossary1'));
    await click(button('Go to definition ↗'));
    expect(sendMessage).toHaveBeenCalledWith(6, { type: 'REFPIN_SCROLL_TO_ANCHOR', anchorId: 'def' });
    await click(container.querySelector('summary')!);
    await click(button('Copy Markdown'));
    const markdown = writeText.mock.lastCall![0];
    expect(markdown).toContain('Algorithm 2');
    expect(markdown).toContain('Multi-Head Attention');
    expect(markdown).not.toContain('P.0');
    // The public translation channel asks once before any text is sent from the page.
    localStorage.removeItem('refpin.freeTranslateConsent.v1');
    await click(button('Translate'));
    expect(container.textContent).toContain('Use the public translation service?');
    expect(sendMessage).not.toHaveBeenCalledWith(6, expect.objectContaining({ type: 'REFPIN_PAGE_TRANSLATE_START' }));
    await click(button('Continue'));
    expect(sendMessage).toHaveBeenCalledWith(6, { type: 'REFPIN_PAGE_TRANSLATE_START', displayMode: 'translated' });
    expect(container.textContent).not.toContain('Use the public translation service?');
    // Theme lives in the overflow menu now.
    await click(button('Settings'));
    await click(button('Dark'));
    expect(localStorage.getItem('refpin.theme.v1')).toBe('dark');
    localStorage.setItem('refpin.theme.v1', 'sepia');
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'refpin.theme.v1', storageArea: localStorage })); });
    expect(document.documentElement.dataset.theme).toBe('sepia');
    expect(useReaderStore.getState().scholarLookupEnabled).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
    vi.unstubAllGlobals();
  }
});
