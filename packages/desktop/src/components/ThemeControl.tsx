import { themeChoiceLabel, themeChoices, type ThemeChoice } from '../theme';

export function ThemeControl({
  choice,
  onChoice,
}: {
  choice: ThemeChoice;
  onChoice: (choice: ThemeChoice) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-[var(--ns-muted)]">
      <span>Theme</span>
      <select
        data-theme-choice={choice}
        aria-label="Theme"
        className="rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-2 py-1 text-sm text-[var(--ns-text)] outline-none focus:border-[var(--ns-brass)]"
        value={choice}
        onChange={(event) => {
          const next = event.target.value;
          if (next === 'light' || next === 'dark' || next === 'system') onChoice(next);
        }}
      >
        {themeChoices.map((item) => (
          <option key={item} value={item}>
            {themeChoiceLabel(item)}
          </option>
        ))}
      </select>
    </label>
  );
}
