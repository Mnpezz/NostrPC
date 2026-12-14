import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, Minus, X } from "lucide-react";

export interface WindowFrameProps {
  id: string;
  title: string;
  icon?: React.ReactNode;
  zIndex: number;
  initialPos: { x: number; y: number };
  initialSize: { w: number; h: number };
  minimized: boolean;
  onFocus: () => void;
  onMinimize: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

export function WindowFrame({
  title,
  icon,
  zIndex,
  initialPos,
  initialSize,
  minimized,
  onFocus,
  onMinimize,
  onClose,
  children,
}: WindowFrameProps) {
  const [pos, setPos] = useState(initialPos);
  const [maximized, setMaximized] = useState(false);
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 768,
  );
  const dragState = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (minimized) return null;

  const isFullscreen = maximized || isMobile;

  const handlePointerDown = (e: React.PointerEvent) => {
    if (isFullscreen) return;
    if ((e.target as HTMLElement).closest("button")) return;
    onFocus();
    dragState.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragState.current) return;
    const dx = e.clientX - dragState.current.startX;
    const dy = e.clientY - dragState.current.startY;
    setPos({
      x: Math.max(0, dragState.current.origX + dx),
      y: Math.max(0, dragState.current.origY + dy),
    });
  };

  const handlePointerUp = () => {
    dragState.current = null;
  };

  return (
    <div
      onMouseDown={onFocus}
      style={
        isFullscreen
          ? { zIndex, top: 0, left: 0, width: "100%", height: "calc(100dvh - 48px)" }
          : {
              zIndex,
              top: `${pos.y}px`,
              left: `${pos.x}px`,
              width: `${initialSize.w}px`,
              height: `${initialSize.h}px`,
              maxWidth: "calc(100vw - 16px)",
              maxHeight: "calc(100dvh - 64px)",
            }
      }
      className={`fixed flex flex-col border border-slate-700/80 bg-slate-950/95 shadow-2xl backdrop-blur-md overflow-hidden ${
        isFullscreen ? "rounded-none border-x-0 border-t-0" : "rounded-xl"
      }`}
    >
      {/* Window Titlebar */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={() => !isMobile && setMaximized((m) => !m)}
        className={`h-10 shrink-0 bg-slate-900/95 border-b border-slate-800 px-3 flex items-center justify-between select-none ${
          isFullscreen ? "" : "cursor-grab active:cursor-grabbing"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 text-xs font-medium text-slate-200">
          {icon}
          <span className="truncate">{title}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onMinimize}
            title="Minimize"
            className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          {!isMobile && (
            <button
              type="button"
              onClick={() => setMaximized((m) => !m)}
              title={maximized ? "Restore" : "Maximize"}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              {maximized ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close"
            className="p-1.5 rounded hover:bg-rose-600/80 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Window Content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
    </div>
  );
}
