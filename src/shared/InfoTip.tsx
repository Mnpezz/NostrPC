import { useState } from "react";
import { Info } from "lucide-react";

interface InfoTipProps {
  title: string;
  description: string;
}

export function InfoTip({ title, description }: InfoTipProps) {
  const [open, setOpen] = useState(false);

  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`Info about ${title}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="rounded-full p-0.5 text-slate-500 hover:text-indigo-300 transition cursor-pointer"
      >
        <Info className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[10000] ml-6 w-60 rounded-lg border border-slate-700 bg-slate-900/95 p-2.5 text-left shadow-2xl backdrop-blur-md pointer-events-none"
        >
          <div className="text-[11px] font-semibold text-slate-100">{title}</div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400 font-normal normal-case tracking-normal">
            {description}
          </p>
        </div>
      )}
    </span>
  );
}
