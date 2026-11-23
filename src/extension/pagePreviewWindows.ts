import {
  clampPreviewFrame, closePreview, dragPreviewFrame, fitPreviewFrame, focusPreview,
  MAX_PREVIEW_WINDOWS, openPreview, type PreviewFrame, type ResizeEdge,
} from '../components/dock/previewWindows';
import { t } from '../i18n/core';

interface PagePreview {
  id: string;
  opened: number;
  frame: PreviewFrame;
  element: HTMLDivElement;
  events: AbortController;
}

function place(preview: PagePreview, frame: PreviewFrame) {
  preview.frame = frame;
  const style = preview.element.style;
  style.left = frame.left + 'px';
  style.top = frame.top + 'px';
  style.width = frame.width + 'px';
  style.height = frame.height + 'px';
}

const edges: ResizeEdge[] = ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'];

export function createPagePreviewWindows(layer: HTMLElement) {
  let stack: PagePreview[] = [];
  let sequence = 0;
  let hostEvents: AbortController | undefined;

  function update(next: PagePreview[]) {
    for (const preview of stack) {
      if (next.includes(preview)) continue;
      preview.events.abort();
      preview.element.remove();
    }
    stack = next;
    stack.forEach(({ element }, index) => { element.style.zIndex = String(index + 1); });
    if (!stack.length) {
      hostEvents?.abort();
      hostEvents = undefined;
    }
  }

  function clear() { update([]); }

  function watchHost() {
    hostEvents = new AbortController();
    const { signal } = hostEvents;
    window.addEventListener('resize', () => {
      for (const preview of stack) place(preview, clampPreviewFrame(preview.frame, window, 'viewport'));
    }, { signal });
    window.addEventListener('pagehide', clear, { signal });
    // 扩展停用时旧 content script 的 DOM 可能仍在页内。仅在有浮窗时检查失效的上下文。
    const timer = window.setInterval(() => {
      if (!globalThis.chrome?.runtime?.id || !layer.isConnected) clear();
    }, 1000);
    signal.addEventListener('abort', () => window.clearInterval(timer), { once: true });
  }

  function open(imageUrl: string, label: string, caption: string) {
    if (stack.some(preview => preview.id === imageUrl)) {
      update(focusPreview(stack, imageUrl));
      return;
    }
    const cascade = stack.length;
    const element = document.createElement('div');
    element.className = 'lightbox-window';
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-label', label);
    const preview: PagePreview = {
      id: imageUrl, opened: sequence++, element, events: new AbortController(),
      frame: fitPreviewFrame(null, window, cascade, 'viewport'),
    };
    const { signal } = preview.events;
    const header = document.createElement('div');
    header.className = 'lightbox-titlebar';
    const title = document.createElement('strong');
    title.textContent = label;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', t('common.close'));
    close.addEventListener('click', () => update(closePreview(stack, imageUrl)), { signal });
    header.append(title, close);

    const image = document.createElement('img');
    image.className = 'lightbox-img';
    image.alt = label;
    image.draggable = false;
    let adjusted = false;
    image.addEventListener('load', () => {
      if (!adjusted && image.naturalWidth && image.naturalHeight) {
        place(preview, fitPreviewFrame({ width: image.naturalWidth, height: image.naturalHeight }, window, cascade, 'viewport'));
      }
    }, { signal, once: true });
    image.src = imageUrl;
    const description = document.createElement('div');
    description.className = 'lightbox-cap';
    description.textContent = caption;
    element.append(header, image, description);
    for (const edge of edges) {
      const handle = document.createElement('div');
      handle.dataset.edge = edge;
      element.append(handle);
    }

    let gesture: { id: number; kind: 'move' | ResizeEdge; start: PreviewFrame; x: number; y: number } | null = null;
    element.addEventListener('pointerdown', event => {
      update(focusPreview(stack, imageUrl));
      const target = event.target as HTMLElement;
      if (event.button !== 0 || gesture || target.closest('button')) return;
      const kind = header.contains(target) ? 'move' : target.dataset.edge as ResizeEdge | undefined;
      if (!kind) return;
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      adjusted = true;
      gesture = { id: event.pointerId, kind, start: preview.frame, x: event.clientX, y: event.clientY };
    }, { signal });
    element.addEventListener('pointermove', event => {
      if (!gesture || event.pointerId !== gesture.id) return;
      place(preview, dragPreviewFrame(gesture.start, gesture.kind, event.clientX - gesture.x, event.clientY - gesture.y, window, 'viewport'));
    }, { signal });
    const endGesture = (event: PointerEvent) => {
      if (event.pointerId !== gesture?.id) return;
      gesture = null;
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
    };
    element.addEventListener('pointerup', endGesture, { signal });
    element.addEventListener('pointercancel', endGesture, { signal });
    element.addEventListener('lostpointercapture', endGesture, { signal });

    if (!stack.length) watchHost();
    const oldest = stack.reduce((first, item) => item.opened < first.opened ? item : first, preview);
    update(openPreview(stack, preview, MAX_PREVIEW_WINDOWS, oldest.id));
    place(preview, preview.frame);
    layer.append(element);
  }

  function closeTop() {
    const top = stack[stack.length - 1];
    if (!top) return false;
    update(closePreview(stack, top.id));
    return true;
  }

  return { open, closeTop, clear };
}
