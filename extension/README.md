# CandleSense AI — Firefox WebExtension (Manifest V3)

A polished, zero-dependency **Firefox Manifest V3** trading-assistant extension designed for Quotex-style charts. It works on **Desktop Firefox** and **Firefox for Android**, including **Huawei Android devices without Google Play Services** (via Firefox Nightly/Beta or a custom AMO add-on collection).

> **Educational & Demo Mode Only:** This tool is for educational and research purposes only. Trading binary options involves high risk. No profit is guaranteed. Always test on a demo account.

---

## Included Files

1. `manifest.json` — Firefox MV3 manifest (`activeTab`, `storage`, `scripting` only)
2. `content.js` — Visual canvas pixel reader, 2-candle wick reversal engine, non-repainting settlement, and draggable glassmorphism HUD overlay
3. `popup.html` — Responsive popup interface with inline SVG brand logo
4. `popup.js` — Storage synchronization and content-script messaging
5. `styles.css` — Dark glassmorphism mobile-first stylesheet for the popup
6. `overlay.css` — Dark glassmorphism HUD styles with touch support and reduced-motion rules
7. `README.md` — Installation, Android/Huawei guide, and strategy reference

---

## Strategy: Exact 2-Candle Wick Reversal

Confirmed strictly on **candle close** (no repainting, no WebSocket injection, no auto-trading):

### Wick Rule
- **Upper wick exists** if `(high - close) > 0.3 * (high - low)`
- **Lower wick exists** if `(close - low) > 0.3 * (high - low)`

### BULLISH / CALL / UP Signal
- Candle `-2` is **RED** (`close < open`) and has a **lower wick**
- Candle `-1` is **RED** (`close < open`) and has a **lower wick**
- `low[-2] > low[-1]` (decreasing lows)
- Action: **UP / CALL** signal on next candle open

### BEARISH / PUT / DOWN Signal
- Candle `-2` is **GREEN** (`close > open`) and has an **upper wick**
- Candle `-1` is **GREEN** (`close > open`) and has an **upper wick**
- `high[-2] < high[-1]` (increasing highs)
- Action: **DOWN / PUT** signal on next candle open

---

## Installation — Desktop Firefox

1. Open Firefox and navigate to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `manifest.json` from this extension folder.
4. Open a supported trading page (e.g., `https://market-qx.trade/en/trade`).
5. Drag the **CandleSense AI** HUD wherever you prefer and use the toolbar icon for popup controls.

---

## Installation — Firefox for Android & Huawei Devices (No Google Play)

Huawei devices without Google Play Services can install Firefox directly from **Mozilla's official GitHub/FTP releases** or **F-Droid (Mull / Fennec F-Droid)** and load unsigned/self-distributed extensions using a **Custom Add-on Collection** in Firefox Nightly or Firefox Beta:

1. **Install Firefox Nightly or Beta** (no Google Play required):
   - Download the official Android APK from Mozilla (`archive.mozilla.org` or `mozilla.org/firefox/browsers/mobile/android/`) or via **Huawei AppGallery / Petal Search / F-Droid**.
2. **Package the extension**:
   - Zip all 7 files at the **root** of the archive (so `manifest.json` is at the top level, not nested inside a subfolder).
   - Optionally sign it as an unlisted add-on on [addons.mozilla.org (AMO)](https://addons.mozilla.org/developers/) so Firefox Android accepts it permanently.
3. **Create a Custom Add-on Collection on AMO**:
   - Log in at `addons.mozilla.org` -> **Collections** -> **Create a Collection**.
   - Note your **User ID** (numeric) and **Collection Name** (slug).
   - Add your uploaded `CandleSense AI` add-on to the collection.
4. **Enable the Collection in Firefox Nightly/Beta (Android)**:
   - Open Firefox -> **Settings** -> **About Firefox Nightly** (or Beta).
   - Tap the **Firefox logo 5 times** to enable the hidden debug menu.
   - Return to **Settings** -> **Custom Add-on collection**.
   - Enter your **Collection Owner (User ID)** and **Collection Name**.
   - Restart Firefox; open **Add-ons** and install **CandleSense AI**.
5. Navigate to `https://market-qx.trade/en/trade`. The mobile-responsive HUD attaches automatically and supports finger-touch dragging.

*(Alternative quick testing on Android without AMO: connect the phone via USB, enable **USB Debugging**, open Desktop Firefox `about:debugging`, select your device, and temporarily load `manifest.json` via `web-ext run -t firefox-android`.)*

---

## Manifest V3 Note (`action` vs `browser_action`)

In **Manifest V3**, Firefox uses the `"action"` key (which replaces Manifest V2's `"browser_action"`). Using `"action"` ensures clean validation and zero manifest warnings in Firefox Desktop and Firefox for Android 113+.

---

## Privacy, Security & Safety

- **Zero external dependencies:** No CDNs, external fonts, remote images, or external API calls.
- **Zero credentials accessed:** Never inspects login forms, balances, cookies, or account tokens.
- **Zero WebSocket injection & zero auto-trading:** Visual canvas monitoring only in `DEMO` mode.
- **Local storage only:** Settings and signal history stay strictly inside `browser.storage.local`.

---

## Troubleshooting

- **"Chart not detected. Tap Rescan."** — Wait for the chart `<canvas>` to finish rendering after switching assets, then tap **Rescan** inside the HUD.
- **"Canvas read blocked by browser security policy"** — Some embedded cross-origin iframes taint `getImageData`. Make sure you are on the main trading page URL rather than an isolated iframe wrapper.
- **Popup says "Open a supported Quotex-style trading tab"** — Verify the active tab matches one of the URLs in `manifest.json` (`host_permissions` / `content_scripts.matches`).

---

## Risk Disclaimer

This tool is for educational and research purposes only. Trading binary options involves high risk. No profit is guaranteed. Always test on a demo account.
