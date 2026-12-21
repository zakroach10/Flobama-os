"use client";

import { useState } from "react";
import {
  SOCIAL_COLOR_KEYS, SOCIAL_COPY_LIMITS, SOCIAL_PALETTES, SOCIAL_TEXT_SIZES, socialColor, socialTextSize,
  type SocialAppearance, type SocialColorKey,
} from "@/lib/screens/social-appearance";

const LABELS: Record<SocialColorKey, string> = { background: "Background", accent: "Accent", ink: "Lineup text" };
const SWATCH: Record<SocialColorKey, string> = { background: "#e4e2dd", accent: "#f66b3f", ink: "#1b1612" };

export function SocialAppearanceControls({ initial, onChange }: {
  initial: SocialAppearance;
  onChange?: (value: SocialAppearance) => void;
}) {
  const [value, setValue] = useState(initial);
  const [custom, setCustom] = useState(false);
  const scheme = SOCIAL_PALETTES.find((palette) =>
    SOCIAL_COLOR_KEYS.every((key) => palette.colors[key] === value.colors[key]));
  const selected = custom ? "custom" : scheme?.id ?? (Object.keys(value.colors).length ? "custom" : "theme");
  function update(next: SocialAppearance) {
    setValue(next);
    onChange?.(next);
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1.5 text-sm font-medium">
        Text size
        <select name="textSize" value={value.textSize}
          onChange={(event) => update({ ...value, textSize: socialTextSize(event.target.value).id })}
          className="h-11 w-full rounded-lg border border-input bg-background px-3">
          {SOCIAL_TEXT_SIZES.map((size) => <option key={size.id} value={size.id}>{size.label}</option>)}
        </select>
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Color scheme
        <select value={selected} onChange={(event) => {
          const next = event.target.value;
          if (next === "custom") { setCustom(true); return; }
          setCustom(false);
          const palette = SOCIAL_PALETTES.find((palette) => palette.id === next);
          update({ ...value, colors: palette?.colors ?? {} });
        }} className="h-11 w-full rounded-lg border border-input bg-background px-3">
          <option value="theme">Theme default</option>
          {SOCIAL_PALETTES.map((palette) => <option key={palette.id} value={palette.id}>{palette.label}</option>)}
          <option value="custom">Custom colors</option>
        </select>
      </label>
      {SOCIAL_COLOR_KEYS.map((key) => value.colors[key] ? <input key={key} type="hidden" name={key} value={value.colors[key]} /> : null)}
      {selected === "custom" && (
        <div className="flex flex-wrap gap-4 sm:col-span-2">
          {SOCIAL_COLOR_KEYS.map((key) => (
            <div key={key} className="space-y-1 text-xs font-medium">
              <label className="flex items-center gap-2">
                <input type="color" value={value.colors[key] ?? SWATCH[key]}
                  onChange={(event) => update({ ...value, colors: { ...value.colors, [key]: socialColor(event.target.value) } })}
                  className="size-9 rounded border border-input" />
                {LABELS[key]}
              </label>
              {value.colors[key] && <button type="button" className="text-xs underline" onClick={() => {
                const colors = { ...value.colors };
                delete colors[key];
                update({ ...value, colors });
              }}>Reset {LABELS[key].toLowerCase()}</button>}
            </div>
          ))}
        </div>
      )}
      <label className="grid gap-1.5 text-sm font-medium">
        Custom headline
        <input name="headlineText" maxLength={SOCIAL_COPY_LIMITS.headlineText} value={value.copy.headlineText ?? ""}
          onChange={(event) => setValue({ ...value, copy: { ...value.copy, headlineText: event.target.value } })}
          onBlur={() => onChange?.(value)}
          placeholder="Use the selected headline" className="h-11 w-full rounded-lg border border-input bg-background px-3" />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Footer note
        <input name="footerText" maxLength={SOCIAL_COPY_LIMITS.footerText} value={value.copy.footerText ?? ""}
          onChange={(event) => setValue({ ...value, copy: { ...value.copy, footerText: event.target.value } })}
          onBlur={() => onChange?.(value)}
          placeholder="Optional, e.g. Doors open at 5" className="h-11 w-full rounded-lg border border-input bg-background px-3" />
      </label>
      <p className="text-xs text-muted-foreground sm:col-span-2">Larger text can add a page. Show names and times still come from Show Schedule.</p>
    </div>
  );
}
