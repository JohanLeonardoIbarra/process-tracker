import type { CSSProperties } from "react";

interface ShimmerTitleProps {
  text: string;
  className?: string;
}

export function ShimmerTitle({ text, className = "" }: ShimmerTitleProps) {
  return (
    <h1
      aria-label={text}
      className={`m-0 inline-flex items-center whitespace-nowrap ${className}`}
    >
      <span className="sr-only">{text}</span>
      {Array.from(text).map((ch, idx) => (
        <span
          key={`${idx}-${ch}`}
          aria-hidden="true"
          className="shimmer-char"
          style={{ "--i": idx } as CSSProperties}
        >
          {ch === " " ? "\u00A0" : ch}
        </span>
      ))}
    </h1>
  );
}

interface ShimmerLabelProps {
  text: string;
  className?: string;
}

export function ShimmerLabel({ text, className = "" }: ShimmerLabelProps) {
  return (
    <span
      aria-label={text}
      className={`inline-flex items-center whitespace-nowrap ${className}`}
    >
      {Array.from(text).map((ch, idx) => (
        <span
          key={`${idx}-${ch}`}
          aria-hidden="true"
          className="btn-shimmer-char"
          style={{ "--i": idx } as CSSProperties}
        >
          {ch === " " ? "\u00A0" : ch}
        </span>
      ))}
    </span>
  );
}
