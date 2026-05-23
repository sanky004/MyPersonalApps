// One-off script: generate Play Store assets from assets/icon.png
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'assets', 'icon.png');
const OUT_DIR = path.join(__dirname, '..', 'play-store-assets');
fs.mkdirSync(OUT_DIR, { recursive: true });

async function main() {
  // ---------- 1. App icon 512x512 (no alpha for Play Store hi-res) ----------
  await sharp(SRC)
    .resize(512, 512, { fit: 'cover' })
    .flatten({ background: '#000000' }) // remove any transparency
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUT_DIR, 'icon-512.png'));
  console.log('✓ icon-512.png');

  // ---------- 2. Feature graphic 1024x500 ----------
  // Background: dark gradient. Place icon on left, text on right.
  const W = 1024, H = 500;

  // Build a dark gradient SVG background
  const bgSvg = Buffer.from(`
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%"   stop-color="#000000"/>
          <stop offset="50%"  stop-color="#1a1208"/>
          <stop offset="100%" stop-color="#0a0a14"/>
        </linearGradient>
        <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%"   stop-color="#FFD700"/>
          <stop offset="100%" stop-color="#FFA500"/>
        </linearGradient>
        <linearGradient id="silver" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%"   stop-color="#E0E0E0"/>
          <stop offset="100%" stop-color="#A8A8A8"/>
        </linearGradient>
      </defs>
      <rect width="${W}" height="${H}" fill="url(#g)"/>
      <!-- decorative subtle grid -->
      <g opacity="0.05" stroke="#fff" stroke-width="1">
        ${Array.from({length:10}).map((_,i)=>`<line x1="0" y1="${i*50}" x2="${W}" y2="${i*50}"/>`).join('')}
        ${Array.from({length:20}).map((_,i)=>`<line x1="${i*50}" y1="0" x2="${i*50}" y2="${H}"/>`).join('')}
      </g>
    </svg>
  `);

  // Build text SVG
  const textSvg = Buffer.from(`
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <style>
        .title  { font: 700 64px 'Segoe UI', Arial, sans-serif; }
        .sub    { font: 500 32px 'Segoe UI', Arial, sans-serif; fill: #c8c8c8; }
        .tag    { font: 600 22px 'Segoe UI', Arial, sans-serif; fill: #ffd700; letter-spacing: 2px; }
        .brand  { font: 600 20px 'Segoe UI', Arial, sans-serif; fill: #888; letter-spacing: 3px; }
      </style>
      <text x="430" y="140" class="tag">LIVE IBJA RATES</text>
      <text x="430" y="220" class="title" fill="url(#gold)">Gold</text>
      <text x="555" y="220" class="title" fill="#ffffff">·</text>
      <text x="580" y="220" class="title" fill="url(#silver)">Silver</text>
      <text x="430" y="290" class="sub">Tracker &amp; Calculator</text>
      <text x="430" y="350" class="sub" style="font-size:24px; fill:#999;">Daily rates · 7-day chart · ₹ in INR</text>
      <text x="430" y="460" class="brand">BY VIBECO</text>
      <defs>
        <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%"   stop-color="#FFD700"/>
          <stop offset="100%" stop-color="#FFA500"/>
        </linearGradient>
        <linearGradient id="silver" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%"   stop-color="#E8E8E8"/>
          <stop offset="100%" stop-color="#B0B0B0"/>
        </linearGradient>
      </defs>
    </svg>
  `);

  // Icon: resize source icon to ~360x360 and place on left
  const iconResized = await sharp(SRC).resize(360, 360, { fit: 'contain', background: { r:0, g:0, b:0, alpha:0 } }).png().toBuffer();

  await sharp(bgSvg)
    .composite([
      { input: iconResized, top: 70, left: 40 },
      { input: textSvg,     top: 0,  left: 0  },
    ])
    .flatten({ background: '#000000' })
    .png({ compressionLevel: 9 })
    .toFile(path.join(OUT_DIR, 'feature-graphic-1024x500.png'));
  console.log('✓ feature-graphic-1024x500.png');

  console.log('\nAll done. Files in:', OUT_DIR);
}

main().catch(e => { console.error(e); process.exit(1); });
