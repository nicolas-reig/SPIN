# Panel motion tuner

The tuner provides independent sliders and replay controls for the left sidebar and the right inspector. Its reset values match the production springs at the time it was archived. The velocity sliders show the spring model's initial velocity before applying the playback multiplier.

## Temporary activation

Start from a disposable checkout of SPIN with local test content. Run these commands from its repository root.

```sh
git apply --check dev-tools/panel-motion-tuner/enable.patch
git apply dev-tools/panel-motion-tuner/enable.patch
cp dev-tools/panel-motion-tuner/panel-motion-tuner.js frontend/js/
cp dev-tools/panel-motion-tuner/panel-motion-tuner.css frontend/css/
```

The activation patch adds the opt-in app import, replay hooks, and spring support for the wider slider ranges. If the check fails on a later revision, update the patch against that revision before continuing.

Set up the [local SPIN installation](../../README.md#usage) with `frontend/` as the document root. Open `index.html?panel-motion=1` on that local server. On desktop, select an exhibit so both panels are visible. `Replay animation` runs each panel independently, `Scale all` multiplies its displayed values, and `Reset` restores its starting values. The tuner follows the browser's reduced-motion preference.

When finished, discard the disposable checkout or reverse the patch and remove the two copied assets.

```sh
git apply -R dev-tools/panel-motion-tuner/enable.patch
rm frontend/js/panel-motion-tuner.js frontend/css/panel-motion-tuner.css
```
