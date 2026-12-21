# @nuclearplayer/themes

Theme engine utilities for Nuclear. Tailwind v4 consumes CSS custom properties from `@nuclearplayer/tailwind-config/global.css`. All runtime theming is done by swapping CSS variables; no tokens are duplicated in TS.

- Basic themes are CSS files that override surface variables via `data-theme-id` on `:root`.
- Advanced themes are JSON files parsed at runtime and injected as a single `<style id="advanced-theme">`.
- Dark mode is controlled exclusively by `[data-theme='dark']`.

## Public API

- `listBasicThemes()` → built-in themes metadata
- `setBasicTheme(id)` → sets `data-theme-id` on `documentElement`
- `applyAdvancedTheme(theme)` → validates and injects CSS for vars/dark
- `clearAdvancedTheme()` → removes the injected style tag

Built-in basic theme IDs are namespaced (for example `sonarium:brand` for the default theme and `nuclear:aurora` for the upstream themes) to avoid collisions. `DEFAULT_THEME_ID` is `sonarium:brand`; unknown or legacy persisted IDs fall back to it.

## Advanced theme JSON (v2)

```json
{
  "version": 2,
  "name": "My Theme",
  "vars": { "background": "oklch(...)" },
  "dark": { "background": "oklch(...)" }
}
```

Keys correspond to CSS var names without the leading `--`. Keys must match `^[a-z0-9][a-z0-9-]*$`; values must not contain `{`, `}`, or `;`. Themes with `version` other than `2` are ignored.

See [packages/docs/themes/themes-advanced.md](../docs/themes/themes-advanced.md) to learn how themes work.

## Testing

Snapshot tests assert the generated CSS is stable. This package avoids any non-CSS source of truth for theme values.
