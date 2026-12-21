import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { cn } from "./ui";

const LENGTH = 6;

export default function OtpInput({
  value,
  onChange,
  disabled = false,
  error = false,
  autoFocus = true,
  onComplete,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: boolean;
  autoFocus?: boolean;
  onComplete?: (code: string) => void;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: LENGTH }, (_, i) => value[i] ?? "");

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const setValue = (next: string, focusIndex?: number) => {
    const clean = next.replace(/\D/g, "").slice(0, LENGTH);
    onChange(clean);
    if (clean.length === LENGTH && onComplete) onComplete(clean);
    if (focusIndex !== undefined) refs.current[Math.min(Math.max(focusIndex, 0), LENGTH - 1)]?.focus();
  };

  const handleChange = (index: number, raw: string) => {
    const typed = raw.replace(/\D/g, "");
    if (!typed) {
      setValue(digits.map((d, i) => (i === index ? "" : d)).join(""));
      return;
    }
    if (typed.length > 1) {
      // Typed or autofilled several digits at once.
      const merged = (digits.slice(0, index).join("") + typed).slice(0, LENGTH);
      setValue(merged, merged.length);
      return;
    }
    const next = [...digits];
    next[index] = typed;
    const joined = next.join("").slice(0, LENGTH);
    setValue(joined, index + 1);
  };

  const handleKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace") {
      event.preventDefault();
      if (digits[index]) {
        const next = [...digits];
        next[index] = "";
        setValue(next.join(""), index);
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = "";
        setValue(next.join(""), index - 1);
      }
    } else if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      refs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < LENGTH - 1) {
      event.preventDefault();
      refs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, LENGTH);
    if (pasted) setValue(pasted, pasted.length - 1 >= LENGTH - 1 ? LENGTH - 1 : pasted.length);
  };

  return (
    <div className="flex justify-center gap-2 sm:gap-3" onPaste={handlePaste}>
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          maxLength={LENGTH}
          aria-label={`Digit ${index + 1} of ${LENGTH}`}
          disabled={disabled}
          value={digit}
          onChange={(e) => handleChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onFocus={(e) => e.target.select()}
          className={cn(
            "h-13 w-10 rounded-xl border bg-void/80 text-center font-mono text-xl font-semibold text-paper outline-none transition-all duration-150 sm:h-14 sm:w-12 sm:text-2xl",
            "focus:border-cyan focus:ring-2 focus:ring-cyan/25 focus:shadow-cyan",
            digit ? "border-electric/60 shadow-[0_0_14px_-4px_rgba(22,119,255,0.6)]" : "border-ice/20",
            error && "border-crit/70 ring-2 ring-crit/20 animate-[shake_0.25s]",
            disabled && "opacity-50"
          )}
          style={{ height: 54, width: 44 }}
        />
      ))}
    </div>
  );
}
