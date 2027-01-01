import React from 'react';

export function Segments<T extends string | number>({
  label,
  options,
  value,
  onChange
}: {
  label: string;
  options: readonly Readonly<{ value: T; label: string }>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="em-segments inline-flex overflow-hidden rounded-md border border-border"
    >
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          className="em-focus min-h-[26px] border-l border-border px-2.5 text-xs first:border-l-0"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
