# NuvoraOS Settings Reference

All settings are stored in `settings.json` in the app config directory (`%APPDATA%/com.fruyorsan.nuvoraos/`, derived from the Tauri app identifier). The file is a flat JSON object with `nuvoraos-` prefixed keys. NuvoraOS watches this file for external changes and applies them in real-time.

## Quick Start

Edit `settings.json` with any text editor while NuvoraOS is running. Changes are applied immediately — no restart required.

```json
{
  "nuvoraos-dock-enabled": "true",
  "nuvoraos-dock-mode": "smart",
  "nuvoraos-theme-mode": "dark",
  "nuvoraos-scale": "1.0"
}
```

## Settings Keys

### Dock

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-dock-enabled` | `"true"` / `"false"` | `"true"` | Show or hide the NuvoraOS Dock (taskbar replacement). |
| `nuvoraos-dock-mode` | `"fixed"` / `"smart"` / `"peek"` | `"smart"` | Dock visibility behavior. **fixed** = always visible as AppBar. **smart** = auto-hide when overlapped by another window or a fullscreen app. **peek** = hidden until cursor approaches bottom edge. Smart/peek still reveal on hover and are clickable even over a fullscreen app — only a thin pre-emptive strip right at the screen edge stays click-through, so other apps' own edge-hugging UI (e.g. a Snipping Tool selection) is never intercepted. |
| `nuvoraos-dock-preview-enabled` | `"true"` / `"false"` | `"true"` | Show window thumbnail previews when hovering dock icons. |
| `nuvoraos-dock-hide-delay` | number string (ms) | `"800"` | Smart and peek dock only. How long the dock stays up after the cursor leaves. Options from `800` up to `10800000` (3 h). |
| `nuvoraos-dock-preview-delay` | number string (ms) | `"300"` | How long the cursor rests on a dock icon before its window preview opens. Options `0`, `100`, `200`, `300`, `500`, `800`. Only used while previews are on (`nuvoraos-dock-preview-enabled`). |
| `nuvoraos-dock-attention-enabled` | `"true"` / `"false"` | `"true"` | Show a dot on running apps that want attention: the ones that flash their taskbar button (chat apps on a new message, for example), until you switch to them. When an app puts an unread count in its window title, like `(3) Inbox` or `Telegram (5)`, the dot shows the number. Off in Legacy Mode. |
| `nuvoraos-dock-search-enabled` | `"true"` / `"false"` | `"true"` | Show a search icon next to Start. What it opens is set by `nuvoraos-dock-search-provider`. |
| `nuvoraos-dock-search-provider` | `"windows"` / `"cmdpal"` / `"ptrun"` / `"raycast"` / `"shortcut"` | `"windows"` | What the dock's search icon opens. **windows** = Windows Search (Win+S). **cmdpal** = PowerToys Command Palette and **ptrun** = PowerToys Run, opened the same way as their own hotkey, so they follow your PowerToys settings. **raycast** = presses Raycast's shortcut (`nuvoraos-dock-search-shortcut`, or Alt+Space if empty), since Raycast for Windows can't be opened by another app yet. **shortcut** = presses `nuvoraos-dock-search-shortcut` for any other launcher. If the chosen launcher isn't running, or the shortcut can't be read, Windows Search opens instead and the dock shows why above the search icon. Legacy Mode always uses Windows Search. |
| `nuvoraos-dock-search-shortcut` | string | `""` | Shortcut pressed for `raycast` and `shortcut`, written like `"Alt+Space"` or `"Win+Ctrl+K"`: any of Win, Ctrl, Alt, Shift, then one key (a letter, digit, F1 to F24, Space, Enter, Tab, Esc, arrows, Home, End, PageUp, PageDown, Insert, Delete, Backspace, or one of `` ` - = , . / ; ' [ ] \ ``). |
| `nuvoraos-dock-calendar-enabled` | `"true"` / `"false"` | `"true"` | Show a calendar icon next to the search icon that opens the Calendar window. The Calendar window is also in the dock's NuvoraOS Options menu, the tray menu, and the notch calendar's open button. |
| `nuvoraos-dock-tray-enabled` | `"true"` / `"false"` | `"true"` | Show a ^ button in the dock that opens the hidden tray icons popup. Hidden in Legacy Mode. |
| `nuvoraos-dock-taskview-enabled` | `"true"` / `"false"` | `"false"` | Show a Task View button next to the calendar icon (Win+Tab). Hidden in Legacy Mode. |
| `nuvoraos-dock-show-desktop-corner` | `"true"` / `"false"` | `"false"` | Show a thin bar at the right end of the dock that shows the desktop (Win+D) when clicked, and do the same for a click in the very bottom-right corner of the screen (a 6 px square on the dock's monitor, not while a fullscreen app is in front). |
| `nuvoraos-dock-recycle-enabled` | `"true"` / `"false"` | `"false"` | Show the Recycle Bin in the dock. Hidden in Legacy Mode. |
| `nuvoraos-dock-drives` | JSON array, e.g. `["C","D"]` | `[]` | Drive letters to show as dock buttons that open the drive in Explorer. Hidden in Legacy Mode. |
| `nuvoraos-dock-icon-only` | `"true"` / `"false"` | `"false"` | Minimal icon-only style (no background/padding around icons). |
| `nuvoraos-start-icon` | `"default"` / `"windows"` / `custom:<data URI>` | `"default"` | Start button icon in the dock: the NuvoraOS logo, the Windows logo, or an uploaded image (`custom:` followed by its data URI). |
| `nuvoraos-dock-adaptive` | `"true"` / `"false"` | `"false"` | Fixed dock only. Stretch the dock to full width like a traditional taskbar while a window is maximized, and contract back when it's restored. |
| `nuvoraos-dock-win-number-enabled` | `"true"` / `"false"` | `"true"` | When the taskbar is replaced, Win+1 through Win+9 activate the matching pinned dock app (focus/minimize if running, launch otherwise) instead of the native taskbar slots. |
| `nuvoraos-dock-mixed-reorder` | `"true"` / `"false"` | `"false"` | `"false"` = pinned and running icons stay in two separate groups with a divider between them. `"true"` = a single group — any icon, pinned or not, can be dragged anywhere. |

### Notch

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-notch-edge-delay` | number string (ms) | `"200"` | Smart and peek notch only. How long the cursor has to rest on the top edge before the notch peeks, so sweeping across a maximized window's tabs doesn't trigger it. `0` peeks instantly. Maximum `2000`. Set in Settings > Notch > Edge delay. |
| `nuvoraos-notch-mode` | `"fixed"` / `"smart"` / `"peek"` | `"fixed"` | Notch (top bar) visibility behavior. **fixed** = always visible, never auto-hides (including over fullscreen apps — matches a real hardware notch, which doesn't disappear either). **smart** = hides when overlapped by another window/fullscreen app, reveals on hover. **peek** = hidden until cursor approaches the top edge, a media event, or a notification. Smart/peek reveal and are fully clickable on hover even over a fullscreen app (only a thin strip right at the screen edge stays click-through, so it never steals input meant for another app). Unlike the Dock, the notch never reserves desktop work-area space, so it never leaves a gap above maximized windows' content. |
| `nuvoraos-notch-timer-progress` | `"true"` / `"false"` | `"true"` | Show an edge progress bar along the bottom of the notch while a timer or Pomodoro session is active. |
| `nuvoraos-notch-scroll-volume` | `"true"` / `"false"` | `"false"` | Scroll with mouse wheel over the volume, brightness and mixer sliders to adjust them. |
| `nuvoraos-agent-api` | `"true"` / `"false"` | `"false"` | Let AI agents on this computer show their status next to the notch. When on, NuvoraOS listens on `127.0.0.1` only, on a random port, and writes the port and a token to `agent.json` in the settings folder. Agents report with `nuvoraos.exe agent <working|needs-input|done|error|clear> [--name NAME] [--project PROJECT]`. Takes effect after a restart. |
| `nuvoraos-agent-sounds` | `"true"` / `"false"` | `"true"` | Play a sound when an AI agent needs input, finishes or fails. Each of the three sounds can be replaced with your own mp3, wav, ogg or m4a file (up to 3 MB) from Settings > Notch > AI agents; the files are kept in the `sounds` folder in the settings folder. |
| `nuvoraos-shelf-persist` | `"true"` / `"false"` | `"false"` | Keep the notch shelf's items after NuvoraOS restarts. The shelf holds files (as links, not copies) and text dropped on the notch; at most 10, newest first. Off clears them when NuvoraOS closes. Files that no longer exist are dropped on start. |
| `nuvoraos-notch-remember-mode` | `"true"` / `"false"` | `"false"` | When the cursor leaves the notch and comes back, reopen the Control Center or Calendar panel you were on instead of resetting to the default (status or music). |
| `nuvoraos-panel-control-center-enabled` | `"true"` / `"false"` | `"true"` | Include the Control Center when scrolling through the notch panels. |
| `nuvoraos-panel-shelf-enabled` | `"true"` / `"false"` | `"true"` | Include the Shelf panel and accept files and text dropped on the notch. |
| `nuvoraos-panel-order` | JSON string, e.g. `"[\"status\",\"music\"]"` | unset | Order of the notch panels when scrolling: `command-center`, `status`, `music`, `calendar`, `shelf`. Missing panels are added at the end. Unset keeps the default order, where Music moves in front of Status while something plays. Set in Settings > Notch > Panel Order. |
| `nuvoraos-native-notch` | `"true"` / `"false"` | `"false"` | Experimental: draw the notch with a native Direct2D window instead of the WebView. Off by default; `NUVORAOS_NATIVE_NOTCH=1` forces it on and `NUVORAOS_NATIVE_NOTCH=0` forces it off. If Direct2D or DirectComposition fails to start, NuvoraOS silently falls back to the WebView notch. |
| `nuvoraos-cc-layout` | JSON string | unset | Which Control Center items show, and their order: `{"tiles":[...],"buttons":[...],"sliders":[...]}`. Tiles: `network`, `dock-mode`, `bluetooth`, `notch-mode`. Buttons: `dnd`, `battery-saver`, `tray`, `notifications`, `settings`, `restart`. Sliders: `volume`, `brightness`. An item that is not listed is hidden. A missing list shows all its items in the default order. Set in Settings > Notch > Control Center layout, by dragging items in, out and around like the status widgets. |

### Monitors

The dock and the notch each choose their monitors separately. In Settings this is the **Show On** dropdown on the Dock and Notch tabs.

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-dock-monitor-mode` | `"primary"` / `"all"` / `"specific"` | `"primary"` | Where the dock appears. **primary** = your primary display only. **all** = every connected display gets its own dock. **specific** = the single display named in `nuvoraos-dock-monitor-id`. |
| `nuvoraos-dock-monitor-id` | string | `""` | Windows display name of the monitor to use when the dock mode is `"specific"` (for example `\\.\DISPLAY2`). Set automatically when you pick a monitor in Settings. |
| `nuvoraos-notch-monitor-mode` | `"primary"` / `"all"` / `"specific"` | `"primary"` | Where the notch appears. Same values as the dock. |
| `nuvoraos-notch-monitor-id` | string | `""` | Windows display name of the monitor to use when the notch mode is `"specific"`. Set automatically when you pick a monitor in Settings. |

If the chosen monitor is unplugged, NuvoraOS falls back to the primary display.

With **All Monitors** and more than one display, the **Per-Monitor Behavior** toggle on the Dock and Notch tabs gives each monitor its own Fixed / Smart / Peek. Turning it off goes back to one behavior for all of them.

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-dock-mode-by-monitor` | JSON string | `"{}"` | Per-monitor dock behavior: a JSON object mapping each Windows display name (as in `nuvoraos-dock-monitor-id`) to `"fixed"`, `"smart"` or `"peek"`. A monitor without an entry uses `nuvoraos-dock-mode`. |
| `nuvoraos-notch-mode-by-monitor` | JSON string | `"{}"` | Same as above for the notch, falling back to `nuvoraos-notch-mode`. |

### Dock right-click menu

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-dock-menu-hidden` | JSON array | `[]` | Ids of the built-in dock menu entries to hide: `addApp`, `calendar`, `settings`, `taskManager`, `restart`, `clearIcons`, `quit`. An empty array shows all of them. Set from Settings > Dock > Right-click menu. |
| `nuvoraos-dock-menu-shortcuts` | JSON array | `[]` | Your own dock menu entries, each `{"id":"…","label":"…","path":"C:\\…"}`. Clicking one opens its `path`. Added with the file picker in Settings > Dock > Right-click menu. |


### Weather

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-weather-enabled` | `"true"` / `"false"` | `"true"` | Show weather widget in the notch status bar. |
| `nuvoraos-weather-city` | string | `""` | Manually set city name for weather. Empty string = auto-detect via IP geolocation (HTTPS only). If detection fails and no city is set, no weather is shown. |
| `nuvoraos-weather-lat` | number string | (auto) | Latitude coordinate for weather. Set automatically when a city is selected. |
| `nuvoraos-weather-lon` | number string | (auto) | Longitude coordinate for weather. Set automatically when a city is selected. |
| `nuvoraos-weather-cached-temp` | number string | (none) | Cached temperature value shown before next API fetch. |
| `nuvoraos-weather-cached-condition` | string | (none) | Cached weather condition text (e.g. "Partly Cloudy"). |
| `nuvoraos-weather-ip-location` | JSON `{"lat":0,"lon":0,"city":""}` | (none) | The last location found from the IP address, kept so the weather still loads when the lookup fails. Set automatically. |
| `nuvoraos-temp-unit` | `"celsius"` / `"fahrenheit"` | `"celsius"` | Temperature display unit. |

### Modules

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-calendar-enabled` | `"true"` / `"false"` | `"true"` | Show the calendar in the notch's calendar panel. |
| `nuvoraos-timer-enabled` | `"true"` / `"false"` | follows `nuvoraos-calendar-enabled` | Show the countdown timer (presets and a custom time) in the notch's calendar panel. |
| `nuvoraos-timer-sound-enabled` | `"true"` / `"false"` | `"true"` | Play a short chime when the countdown timer finishes. |
| `nuvoraos-stopwatch-enabled` | `"true"` / `"false"` | follows `nuvoraos-calendar-enabled` | Show the stopwatch (with laps) next to the timer. |
| `nuvoraos-dual-clock-enabled` | `"true"` / `"false"` | `"false"` | Show a second clock for another time zone next to the time in the notch. Follows `nuvoraos-time-format-24h`, and shows `+1` / `−1` when that zone is on a different day. |
| `nuvoraos-dual-clock-zone` | IANA time zone string | `"UTC"` | Time zone of the second clock, for example `"Asia/Tokyo"`. Set by searching a city or time zone in Settings › Notch › Dual Clock. |
| `nuvoraos-dual-clock-label` | string | `"UTC"` | Name shown beside the second clock, for example `"Tokyo"`. |
| `nuvoraos-calendar-view` | `"day"` / `"week"` / `"month"` / `"agenda"` | `"month"` | Which view the notch calendar shows once a calendar source is connected. Set by the Day / Week / Month / Agenda switcher in the notch. |
| `nuvoraos-calendar-window-view` | `"day"` / `"week"` / `"month"` / `"agenda"` | `"month"` | Which view the Calendar window opens on. It remembers the last one you used. |
| `nuvoraos-calendar-hidden` | JSON array of strings | `[]` | Calendars you switched off in the Calendar window. Set by the window. |
| `nuvoraos-clock-tab` | `"timer"` / `"stopwatch"` | `"timer"` | Which tab the notch clock panel opens on. It remembers the last one you used. |
| `nuvoraos-music-mode-enabled` | `"true"` / `"false"` | `"true"` | Enable interactive music media widget. |
| `nuvoraos-music-compact-notch` | `"true"` / `"false"` | `"true"` | Show compact music display (visualizer + artwork) in collapsed notch. |

### Calendar Sync (links and CalDAV)

Read-only sync of your calendars into the notch calendar. Open Settings › Notch › Calendar Sync (shown while Calendar is on). There are two ways to connect, and you can use both at once. NuvoraOS never writes to a server.

- **Calendar links** need no password: paste a Google, iCloud, Outlook, Proton, Nextcloud or any other `.ics` / `webcal://` link. Repeating events, exceptions and time zones are expanded locally.
- **CalDAV account** (Nextcloud, iCloud, or any CalDAV server) also reads private calendars, using an app password.

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-caldav-enabled` | `"true"` / `"false"` | `"false"` | Whether calendar sync is active. Set to `"true"` when you connect and `"false"` when you disconnect. |
| `nuvoraos-caldav-url` | string | `""` | Server address, for example `cloud.example.com`. A bare host is expanded to `/remote.php/dav/`; you can also give a full CalDAV URL. iCloud uses `https://caldav.icloud.com` (filled in for you) with an app-specific password. |
| `nuvoraos-caldav-username` | string | `""` | Account username. |
| `nuvoraos-caldav-interval` | number string | `"15"` | Minutes between background syncs. Minimum `5`. |

`nuvoraos-caldav-interval` applies to every source, links included. After NuvoraOS restarts or crashes it syncs right away instead of waiting out the interval, and retries a few times if the network isn't back yet.

Secrets are **not** in `settings.json`. The CalDAV app password lives in Windows Credential Manager as `NuvoraOS CalDAV`, and each calendar link (which acts like a password, since anyone holding it can read the calendar) lives there as `NuvoraOS Calendar Link`. Everything else is local to the app config directory:

| File | Contents |
|------|----------|
| `calendar_links.json` | The names and provider of your calendar links (not the links themselves). |
| `calendar_cache.json` | Synced events, so the calendar works offline. Nothing is sent to any third-party service. |

Removing a link or disconnecting the account deletes its stored secret and cached events. If a CalDAV server rejects the login, automatic syncing of that account pauses until you reconnect, so a wrong password can't trigger a lockout. Events from 35 days back to 95 days ahead are synced.

### Music Appearance

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-media-layout` | `"classic"` / `"compact"` | `"classic"` | Expanded player style. **classic** = large album art. **compact** = small thumbnail + controls. |
| `nuvoraos-media-ambience-enabled` | `"true"` / `"false"` | `"true"` | Colored ambient glow behind expanded album art. |
| `nuvoraos-media-compact-glow-enabled` | `"true"` / `"false"` | `"true"` | Glow effect around the collapsed compact thumbnail. |
| `nuvoraos-media-visualizer-enabled` | `"true"` / `"false"` | `"true"` | Audio visualizer bars in music mode. Also accepts `nuvoraos-visualizer-enabled` (legacy alias). |
| `nuvoraos-media-album-art-enabled` | `"true"` / `"false"` | `"true"` | Show album artwork in the notch music display. |
| `nuvoraos-media-artwork-theme` | `"true"` / `"false"` | `"false"` | Tint the notch music panel with colors extracted from the album art. |

### Overlays

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-volume-overlay-enabled` | `"true"` / `"false"` | `"true"` | Show NuvoraOS volume HUD when volume changes (replaces native Windows OSD). |
| `nuvoraos-volume-edge-enabled` | `"true"` / `"false"` | `"true"` | Trigger volume HUD by hovering the left screen edge. |
| `nuvoraos-brightness-overlay-enabled` | `"true"` / `"false"` | `"true"` | Show NuvoraOS brightness HUD when brightness changes. |
| `nuvoraos-brightness-edge-enabled` | `"true"` / `"false"` | `"true"` | Trigger brightness HUD by hovering the right screen edge. |
| `nuvoraos-edge-delay` | number string (ms) | `"300"` | How long the cursor has to rest on the left or right screen edge before the volume or brightness HUD appears. `0` shows it instantly. Only the edge strip of the primary monitor counts, so being on another monitor never opens the HUD. |
| `nuvoraos-volume-side` | `"left"` / `"right"` | `"left"` | Screen edge the volume slider appears on. The brightness slider is moved to the opposite edge when both would share one. |
| `nuvoraos-brightness-side` | `"left"` / `"right"` | `"right"` | Screen edge the brightness slider appears on. |

### Appearance

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-theme-mode` | `"auto"` / `"dark"` / `"light"` / `"custom"` / `"adaptive"` | `"dark"` | Theme mode. **auto** = dark or light, following the Windows app mode. **dark** = dark translucent. **light** = light translucent. **custom** = user-picked color. **adaptive** = follows Windows system accent color. The Presets in Settings › Appearance set `custom` mode with a matching color, saturation, brightness and accent. |
| `nuvoraos-theme-color` | hex string | `"#007aff"` | Custom theme color (used in `custom` and `adaptive` modes). |
| `nuvoraos-theme-opacity` | float string | `"0.80"` | Background opacity (0.1 to 1.0). |
| `nuvoraos-theme-saturation` | float string | `"0.50"` | Color saturation for custom/adaptive themes (0.0 to 1.0). |
| `nuvoraos-theme-brightness` | float string | `"0.15"` | Background brightness for custom/adaptive themes (0.0 to 1.0). |
| `nuvoraos-theme-style` | `"solid"` / `"frosted"` / `"liquid"` / `"material"` | `"solid"` | How the notch, dock and volume/brightness overlays are drawn. **solid** = plain fill. **frosted** = milky haze with fine grain. **liquid** = clear glass with bright rims and a sheen. **material** = Material You tonal palette built from the accent color (the Windows accent when the accent is `mono`). Picking a style in Settings also sets `nuvoraos-theme-opacity` to the value it is tuned for (0.8, 0.6, 0.45, 0.96). The notch and dock windows are transparent, so the glass styles show a blurred copy of the wallpaper on their monitor behind them, lined up with the screen (a solid color desktop shows that color). When an app window is behind them, they switch to a see-through tint so that window shows through instead. The volume/brightness overlays always use the tint. The notch uses a denser fill (at least 82%) while the calendar, command center or shelf is open, so the text stays readable. Legacy Mode always uses Solid with monochrome highlights. |
| `nuvoraos-glass-wallpaper` | `"true"` / `"false"` | `"false"` | Frosted and Liquid only. Show a blurred copy of the desktop wallpaper behind the notch and dock, and the window behind them when there is one. Off keeps the plain tint. Animated wallpapers (Wallpaper Engine) are not shown. |
| `nuvoraos-theme-accent` | `"mono"` / `"system"` / `"custom"` | `"mono"` | Color for toggles, active buttons, sliders, progress bars and today's date. **mono** = the text color (the classic look). **system** = Windows accent. **custom** = `nuvoraos-theme-accent-color`. Ignored in Legacy Mode. |
| `nuvoraos-theme-accent-color` | hex string | `"#0a84ff"` | Accent used when `nuvoraos-theme-accent` is `custom`. |
| `nuvoraos-season-theme` | `"auto"` / `"snow"` / `"rain"` / `"leaves"` / `"blossom"` / `"off"` | `"auto"` | Seasonal decoration on the notch and the dock: snow, rain, falling leaves or blossom settles on the rim and drifts down through the surface. **auto** follows the calendar month (snow in winter, blossom in spring, rain in summer, leaves in autumn); the old `winter`/`spring`/`summer`/`autumn` values still work and map to those effects. Purely cosmetic and CSS-only (about twenty composited spans per window, no timers), so it costs no measurable memory; it is hidden automatically during Automatic Performance Mode and for anyone with Windows' reduced-motion setting on. |
| `nuvoraos-corners-enabled` | `"true"` / `"false"` | `"false"` | Render rounded screen corner overlays on top edges. |

### Status Widgets

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-status-widgets` | JSON string | `{"left":["weather"],"right":["battery"]}` | Widget layout in collapsed notch. Available: `"weather"`, `"battery"`, `"cpu"`, `"ram"`, `"disk"`, `"net"`. The `"battery"` widget (and its low-battery/charging pulses) is automatically suppressed on desktops with no physical battery — detected via Windows' `PowerManager.BatteryStatus`, not the browser's Battery API (which fakes a permanent "100%, charging" reading on desktops). It's also silently dropped from a placed config on such machines, even if set manually or imported from a laptop's settings file. |

Example:
```json
{
  "nuvoraos-status-widgets": "{\"left\":[\"cpu\",\"ram\"],\"right\":[\"battery\",\"net\"]}"
}
```

### System

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `nuvoraos-scale` | float string | `"1.0"` | UI scale factor (0.8 to 1.3). Changing this re-registers AppBars to resize the reserved screen area. |
| `nuvoraos-low-battery-threshold` | integer string | `"20"` | Battery percentage that triggers the low-battery alert pulse (5 to 50, step 5). |
| `nuvoraos-auto-update` | `"true"` / `"false"` | `"false"` | Check for and download updates automatically on startup. |
| `nuvoraos-update-channel` | `"stable"` / `"prerelease"` | `"stable"` | Which releases the updater offers. `"prerelease"` also offers releases published with the pre-release flag, the newest release wins. Never offers a version lower than the running one. Settings > About > Get pre-releases. |
| `nuvoraos-show-update-indicator` | `"true"` / `"false"` | `"true"` | Show a green dot on the notch when an update is available. |
| `nuvoraos-time-format-24h` | `"true"` / `"false"` | `"false"` | Use 24-hour clock format in the notch. When `"false"`, displays 12-hour format with AM/PM. |
| `nuvoraos-language` | `"system"` / language code, e.g. `"en"` | `"system"` | UI language. `"system"` follows the Windows display language and falls back to English when that language has no translation. Missing keys in a translation fall back to English. Translations live in `src/locales/<code>.json` and are registered in `src/i18n.ts` and `src-tauri/src/i18n.rs` (tray menu). Calendar dates and times follow this language too. |
| `nuvoraos-tour-seen` | `"1"` | unset | Set once the first-run tour has been finished or skipped. Delete it to see the tour again, or use Settings > About > Replay Tour. |
| `nuvoraos-legacy-mode` | `"true"` / `"false"` | `"false"` | Keep the classic notch and dock. Turns off features added after 1.4 (dock Task View, Recycle Bin and drive buttons, and later additions). Settings > General > Legacy Mode. |
| `nuvoraos-ram-saver` | `"true"` / `"false"` | `"false"` | Hand unused pages back to Windows a few seconds after you stop interacting, and re-trim while the app stays idle. The app is a WebView2 host, so most of its footprint is cache that Chromium would otherwise keep resident forever; this is what brings it from ~125 MB down to ~20 MB of private working set. Applied live, no restart. Settings > General > Memory Saver. |
| `nuvoraos-ram-ultra` | `"true"` / `"false"` | `"false"` | Adds `--disable-gpu` to the WebView2 arguments, which removes the GPU process and about 140 MB of commit at the cost of software rasterising the blur effects. **Requires a restart** (WebView2 reads its arguments once at startup). Settings > General > Maximum Memory Saving. |
| `nuvoraos-idle-freeze` | `"true"` / `"false"` | `"true"` | When no keyboard or mouse input has happened for 20 seconds and nothing in NuvoraOS is hovered, dragged or mid-menu, holds JavaScript `requestAnimationFrame` loops and stops the audio visualizer across the always-on surfaces and any visible panel (Settings, calendar...). CSS animations and the snow/garland season layer keep running smoothly. WebView2 memory target drops to LOW while frozen. The first input or touch on a frozen window resumes everything immediately; one-shot toast/OSD animations are not paused. Applied live, no restart. |

### Internal (Do Not Edit Manually)

| Key | Type | Description |
|-----|------|-------------|
| `nuvoraos-first-run` | sentinel | Set to `"done"` after first launch. Triggers splash screen if absent. |
| `nuvoraos-app-version` | string | Last known app version. If it differs from current, splash screen is shown on update. |

## Event System

NuvoraOS uses two Tauri events for settings synchronization:

### `settings-changed`
- **Emitted by:** `save_setting` command (frontend or backend)
- **Payload:** `{ "key": "nuvoraos-...", "value": ... }`
- **Purpose:** Broadcasts changes made through the NuvoraOS UI to all windows
- **Key format:** NuvoraOS-prefixed keys as-is (e.g. `"nuvoraos-dock-mode"`)

### `settings-external-changed`
- **Emitted by:** File watcher (detects external edits to `settings.json`)
- **Payload:** `{ "key": "nuvoraos-...", "value": ... }` or `{ "key": "nuvoraos-...", "value": null }` for removed keys
- **Purpose:** Broadcasts changes made by external editors (VS Code, notepad, scripts)
- **Key format:** NuvoraOS-prefixed keys as-is
- **Behavior:** Also syncs values to `localStorage` for instant frontend reads

### Flow
```
External editor saves settings.json
    ↓
File watcher detects change (ReadDirectoryChangesW)
    ↓
Diffs against SETTINGS_CACHE
    ↓
Emits settings-external-changed for each changed/removed key
    ↓
useSettingsSync hook updates React state + localStorage
    ↓
UI re-renders with new values
```

## Example: Changing Dock Mode via Script

```powershell
# PowerShell: switch dock to smart mode
$json = Get-Content "$env:APPDATA\com.fruyorsan.nuvoraos\settings.json" | ConvertFrom-Json
$json.'nuvoraos-dock-mode' = 'smart'
$json | ConvertTo-Json | Set-Content "$env:APPDATA\com.fruyorsan.nuvoraos\settings.json"
```

```python
# Python: disable dock
import json, os
path = os.path.join(os.environ['APPDATA'], 'com.fruyorsan.nuvoraos', 'settings.json')
with open(path) as f: settings = json.load(f)
settings['nuvoraos-dock-enabled'] = 'false'
with open(path, 'w') as f: json.dump(settings, f)
```

## Notes

- All boolean values are strings (`"true"` / `"false"`) for consistency with `localStorage`.
- The `useSettingsSync` hook auto-converts `"true"` / `"false"` strings to booleans.
- `auto-hide` mode values in `nuvoraos-dock-mode` and `nuvoraos-notch-mode` are legacy aliases for `smart` — they are mapped automatically.
- Changing `nuvoraos-scale` triggers AppBar re-registration to adjust reserved screen space.
- Theme changes (`nuvoraos-theme-*`) are applied by reading all theme values from `localStorage` and calling `applyTheme()` — the theme system depends on all the theme keys being in sync.
