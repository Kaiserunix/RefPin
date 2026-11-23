import { useCallback, useRef, useState } from 'react';
import type { PaperAsset } from '../../types/paper';
import { LightboxModal } from './LightboxModal';
import {
  closePreview, fitPreviewFrame, focusPreview, lastIndexWhere, loadImageSize, openPreview,
  type PreviewBounds, type PreviewFrame,
} from './previewWindows';

interface PreviewWindow {
  id: string;
  asset: PaperAsset;
  fromDock: boolean;
  frame: PreviewFrame | null;
}

function hostFor(fromDock: boolean, popout: Window | null) {
  return fromDock && popout ? popout : window;
}

export function usePreviewWindows({
  popoutWindow = null, bounds = 'titlebar', mainHandlesEscape = false,
}: { popoutWindow?: Window | null; bounds?: PreviewBounds; mainHandlesEscape?: boolean } = {}) {
  const [previews, setPreviews] = useState<PreviewWindow[]>([]);
  const popout = useRef(popoutWindow);
  popout.current = popoutWindow;

  const openPreviewWindow = useCallback(async (asset: PaperAsset, fromDock = false) => {
    // 先占叠放位置，避免图片加载的先后改变点击顺序。
    const entry: PreviewWindow = { id: asset.key, asset, fromDock, frame: null };
    setPreviews(list => openPreview(list, entry));
    const size = await loadImageSize(asset.imageUrl);
    setPreviews(list => {
      const index = list.indexOf(entry);
      if (index < 0) return list; // 已关闭、已清空，或重复打开了同一张图。
      const host = hostFor(fromDock, popout.current);
      const cascade = list.slice(0, index).filter(item => hostFor(item.fromDock, popout.current) === host).length;
      const frame = fitPreviewFrame(size, host, cascade, bounds);
      return list.map(item => item === entry ? { ...item, frame } : item);
    });
  }, [bounds]);

  const clearPreviews = useCallback(() => setPreviews([]), []);
  const closeTopPreview = useCallback(() => {
    setPreviews(list => {
      const index = lastIndexWhere(list, item => hostFor(item.fromDock, popout.current) === window);
      return index < 0 ? list : closePreview(list, list[index].id);
    });
  }, []);

  const windows = previews.map((item, index) => {
    if (!item.frame) return null;
    const host = hostFor(item.fromDock, popoutWindow);
    const top = lastIndexWhere(previews, other => !!other.frame && hostFor(other.fromDock, popoutWindow) === host);
    return (
      <LightboxModal key={item.id} asset={item.asset} hostWindow={host} bounds={bounds}
        initialFrame={item.frame} zIndex={60 + index}
        closeOnEscape={index === top && (host !== window || !mainHandlesEscape)}
        onFocus={() => setPreviews(list => focusPreview(list, item.id))}
        onClose={() => setPreviews(list => closePreview(list, item.id))} />
    );
  });
  return { openPreviewWindow, closeTopPreview, clearPreviews, windows };
}
