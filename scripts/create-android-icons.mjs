import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = new URL('../', import.meta.url);
const androidRes = new URL('../android/app/src/main/res/', import.meta.url);
const fullSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="112" fill="#080808"/>
<circle cx="256" cy="230" r="174" fill="none" stroke="#e7b94f" stroke-width="18"/>
<path d="M211 130v200l166-100z" fill="#e7b94f"/>
<text x="256" y="452" text-anchor="middle" font-family="Arial,sans-serif" font-size="58" font-weight="900" letter-spacing="7" fill="#fff">TTR</text>
</svg>`;
const foregroundSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<circle cx="256" cy="220" r="158" fill="none" stroke="#e7b94f" stroke-width="18"/>
<path d="M214 130v180l150-90z" fill="#e7b94f"/>
<text x="256" y="420" text-anchor="middle" font-family="Arial,sans-serif" font-size="58" font-weight="900" letter-spacing="7" fill="#fff">TTR</text>
</svg>`;

const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
for (const [density, size] of Object.entries(densities)) {
  const dir = new URL(`mipmap-${density}/`, androidRes);
  await mkdir(dir, { recursive: true });
  await sharp(Buffer.from(fullSvg)).resize(size, size).png().toFile(fileURLToPath(new URL('ic_launcher.png', dir)));
  await sharp(Buffer.from(fullSvg)).resize(size, size).png().toFile(fileURLToPath(new URL('ic_launcher_round.png', dir)));
  await sharp(Buffer.from(foregroundSvg)).resize(size * 4, size * 4).png().toFile(fileURLToPath(new URL('ic_launcher_foreground.png', dir)));
}
const adaptiveDir = new URL('mipmap-anydpi-v26/', androidRes);
await mkdir(adaptiveDir, { recursive: true });
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ttr_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>`;
await writeFile(new URL('ic_launcher.xml', adaptiveDir), adaptive);
await writeFile(new URL('ic_launcher_round.xml', adaptiveDir), adaptive);
const valuesDir = new URL('values/', androidRes);
await mkdir(valuesDir, { recursive: true });
await writeFile(new URL('ttr_launcher_colors.xml', valuesDir), `<?xml version="1.0" encoding="utf-8"?>
<resources><color name="ttr_launcher_background">#080808</color></resources>`);
console.log('Generated TTR black-and-gold Android launcher icons.');
