import sharp from 'sharp';

const escape = (s) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function welcomeImage(avatar, groupName, count) {
  const svg = `<svg width="900" height="420" xmlns="http://www.w3.org/2000/svg">
<rect width="900" height="420" fill="#0f172a"/><rect y="400" width="900" height="20" fill="#22c55e"/>
<circle cx="450" cy="135" r="86" fill="#22c55e"/>
<text x="450" y="290" font-size="54" font-weight="bold" fill="#fff" text-anchor="middle" font-family="sans-serif">WELCOME</text>
<text x="450" y="338" font-size="30" fill="#cbd5e1" text-anchor="middle" font-family="sans-serif">${escape([...groupName].slice(0, 40).join(''))}</text>
<text x="450" y="376" font-size="22" fill="#94a3b8" text-anchor="middle" font-family="sans-serif">Member #${Number(count)}</text></svg>`;
  const layers = [];
  if (avatar) {
    const mask = Buffer.from('<svg width="160" height="160"><circle cx="80" cy="80" r="80"/></svg>');
    const round = await sharp(avatar).resize(160, 160).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
    layers.push({ input: round, left: 370, top: 55 });
  }
  return sharp(Buffer.from(svg)).composite(layers).png().toBuffer();
}
