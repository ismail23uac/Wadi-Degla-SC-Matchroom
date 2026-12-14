# WD Matchroom (desktop app)

WD's Women's First Team Matchroom as an app for Mac and Windows.

GitHub builds the app automatically every time a file here changes.
Find the installers under **Releases** on the right of this page:

- Mac: `WD-Matchroom-vNN-Mac.dmg`
- Windows: `WD-Matchroom-vNN-Windows-Setup.exe`

## Releasing a new version

1. Upload the new `WD_Womens_First_Team_Matchroom_vNN.html` into the `app` folder
   (and delete the old one).
2. In `package.json`, change `"version"` to the same number, e.g. `"26.0.0"`.
3. Wait about 15 minutes for the green tick under Actions.
4. In the app: Settings → **Update now**.

Only if `main.js` or `preload.js` changed: also raise `"shell"` in `package.json`
by one. The app then asks for the new installer from Releases instead.

## What is in here

- `app/` – the Matchroom app file. The app always opens the newest one.
- `main.js`, `preload.js`, `prompt.*` – the desktop wrapper.
- `build/icon.png` – the app icon.
- `.github/workflows/build.yml` – the automatic build instructions for GitHub.
