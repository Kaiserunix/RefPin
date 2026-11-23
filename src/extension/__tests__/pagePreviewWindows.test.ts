// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { MAX_PREVIEW_WINDOWS } from '../../components/dock/previewWindows';

it('从论文引用连续放大、置顶、拖动并逐层关闭，离开页面或停用时清理', async () => {
  vi.useFakeTimers();
  const runtime = { id: 'refpin', onMessage: { addListener: vi.fn() } };
  vi.stubGlobal('chrome', { runtime });
  document.body.innerHTML = '<article class="ltx_document"><button id="outside">正文</button>' +
    Array.from({ length: MAX_PREVIEW_WINDOWS + 1 }, (_, i) =>
      `<figure id="f${i}"><img src="/fig-${i}.png"><figcaption>Fig. ${i + 1} &lt;em&gt;caption&lt;/em&gt;</figcaption></figure>
       <p><a id="cite${i}" href="#f${i}">Fig. ${i + 1}</a></p>`).join('') + '</article>';
  const host = () => document.querySelector<HTMLElement>('#refpin-shadow-ui-host')!;
  const shadow = () => host().shadowRoot!;
  const windows = () => [...shadow().querySelectorAll<HTMLElement>('[role="dialog"]')];
  function enlarge(i: number) {
    document.getElementById('cite' + i)!.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(125);
    shadow().querySelector<HTMLButtonElement>('button[data-action="zoom"]')!.click();
  }
  const esc = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  const pointer = (target: Element, type: string, x = 0, y = 0) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    target.dispatchEvent(event);
  };
  try {
    await import('../content');
    enlarge(0);
    enlarge(1);
    expect(windows()).toHaveLength(2);
    const [first, second] = windows();
    expect(first.querySelector('em')).toBeNull();
    expect(first.textContent).toContain('<em>caption</em>');
    expect(first.style.top).not.toBe(second.style.top);
    enlarge(0);
    expect(windows()).toHaveLength(2);
    expect(+first.style.zIndex).toBeGreaterThan(+second.style.zIndex);
    pointer(second.querySelector('img')!, 'pointerdown');
    expect(+second.style.zIndex).toBeGreaterThan(+first.style.zIndex);
    esc();
    expect(windows()).toEqual([first]);
    expect(shadow().querySelector<HTMLElement>('.peek')!.style.display).toBe('block');

    expect(host().style.pointerEvents).toBe('none');
    const css = shadow().querySelector('style')!.textContent;
    expect(css).toMatch(/\.lightbox-layer\s*\{[^}]*pointer-events:\s*none/);
    expect(css).toMatch(/\.lightbox-window\s*\{[^}]*pointer-events:\s*auto/);
    const outside = vi.fn();
    document.getElementById('outside')!.addEventListener('click', outside);
    document.getElementById('outside')!.click();
    expect(outside).toHaveBeenCalledOnce();

    // jsdom 没有指针捕获，用同一个 pointerId 走真实窗口监听器。
    first.setPointerCapture = vi.fn();
    first.hasPointerCapture = () => true;
    first.releasePointerCapture = vi.fn();
    pointer(first.querySelector('.lightbox-titlebar')!, 'pointerdown');
    pointer(first, 'pointermove', -2000, -2000);
    expect(first.style.left).toBe('8px');
    pointer(first, 'pointercancel');
    pointer(first, 'pointermove', 300, 300);
    expect(first.style.left).toBe('8px');
    pointer(first.querySelector('[data-edge="se"]')!, 'pointerdown');
    pointer(first, 'pointermove', 2000, 2000);
    expect(parseFloat(first.style.width)).toBe(window.innerWidth - 16);
    pointer(first, 'pointerup');
    vi.stubGlobal('innerWidth', 260);
    window.dispatchEvent(new Event('resize'));
    expect(first.style.width).toBe('244px');
    esc();
    expect(windows()).toHaveLength(0);
    expect(shadow().querySelector<HTMLElement>('.peek')!.style.display).toBe('block');
    esc();
    expect(shadow().querySelector<HTMLElement>('.peek')!.style.display).toBe('none');

    for (let i = 0; i < MAX_PREVIEW_WINDOWS; i++) enlarge(i);
    enlarge(0);
    enlarge(MAX_PREVIEW_WINDOWS);
    expect(windows()).toHaveLength(MAX_PREVIEW_WINDOWS);
    expect(windows().some(el => el.querySelector('img')!.src.endsWith('fig-0.png'))).toBe(false);
    windows()[0].querySelector('button')!.click();
    expect(windows()).toHaveLength(MAX_PREVIEW_WINDOWS - 1);
    window.dispatchEvent(new Event('pagehide'));
    expect(windows()).toHaveLength(0);
    enlarge(0);
    history.pushState({}, '', '/other-paper');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(windows()).toHaveLength(0);
    enlarge(0);
    runtime.id = '';
    vi.advanceTimersByTime(1000);
    expect(windows()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
