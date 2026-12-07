// Draws the app icon from omp's mark (oh-my-pi assets/icon.svg: the π with a plug) and
// writes PNG, ICO and SVG copies. No dependencies: a small supersampling rasteriser + zlib.
// Usage: node scripts/make-icon.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The mark lives in a 120×90 box; the icon is a 128-unit dark tile with the mark centred.
const TILE = 128;
const SCALE = 0.78;
const OX = (TILE - 120 * SCALE) / 2;
const OY = (TILE - 90 * SCALE) / 2;
const LIGHT = [250, 250, 250];
const ORANGE = [249, 115, 22];
const DARK = [13, 13, 13];
/** [kind, color, alpha, ...geometry] in mark coordinates. */
const MARK = [
	["rect", LIGHT, 1, 10, 8, 100, 12, 2],
	["rect", LIGHT, 1, 25, 20, 12, 62, 2],
	["rect", LIGHT, 1, 75, 20, 12, 45, 2],
	["rect", ORANGE, 1, 71, 55, 20, 16, 3],
	["rect", DARK, 1, 76, 59, 3, 8, 1],
	["rect", DARK, 1, 82, 59, 3, 8, 1],
	["circle", ORANGE, 0.8, 18, 14, 2],
	["circle", ORANGE, 0.8, 102, 14, 2],
];

function inRoundRect(px, py, x, y, w, h, r) {
	if (px < x || py < y || px > x + w || py > y + h) return false;
	const cx = Math.min(Math.max(px, x + r), x + w - r);
	const cy = Math.min(Math.max(py, y + r), y + h - r);
	return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

function colorAt(u, v) {
	// u, v in tile units. Returns [r, g, b, a] of the topmost shape.
	if (!inRoundRect(u, v, 0, 0, TILE, TILE, 28)) return [0, 0, 0, 0];
	let c = [...DARK, 1];
	const mx = (u - OX) / SCALE;
	const my = (v - OY) / SCALE;
	for (const [kind, col, alpha, ...g] of MARK) {
		const hit = kind === "rect" ? inRoundRect(mx, my, g[0], g[1], g[2], g[3], g[4]) : (mx - g[0]) ** 2 + (my - g[1]) ** 2 <= g[2] ** 2;
		if (hit) c = [c[0] + (col[0] - c[0]) * alpha, c[1] + (col[1] - c[1]) * alpha, c[2] + (col[2] - c[2]) * alpha, 1];
	}
	return c;
}

function render(size) {
	const SS = 4;
	const px = Buffer.alloc(size * size * 4);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let sy = 0; sy < SS; sy++)
				for (let sx = 0; sx < SS; sx++) {
					const c = colorAt(((x + (sx + 0.5) / SS) / size) * TILE, ((y + (sy + 0.5) / SS) / size) * TILE);
					r += c[0] * c[3];
					g += c[1] * c[3];
					b += c[2] * c[3];
					a += c[3];
				}
			const i = (y * size + x) * 4;
			if (a > 0) {
				px[i] = Math.round(r / a);
				px[i + 1] = Math.round(g / a);
				px[i + 2] = Math.round(b / a);
			}
			px[i + 3] = Math.round((a / (SS * SS)) * 255);
		}
	return px;
}

const CRC = new Uint32Array(256).map((_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
function crc32(buf) {
	let c = 0xffffffff;
	for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, "ascii");
	data.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
}
function png(size) {
	const px = render(size);
	const raw = Buffer.alloc((size * 4 + 1) * size);
	for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(size, 0);
	ihdr.writeUInt32BE(size, 4);
	ihdr.set([8, 6, 0, 0, 0], 8);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
/** ICO container holding PNG-compressed images (Vista and later). */
function ico(sizes) {
	const images = sizes.map(s => png(s));
	const head = Buffer.alloc(6 + 16 * sizes.length);
	head.writeUInt16LE(1, 2);
	head.writeUInt16LE(sizes.length, 4);
	let offset = head.length;
	sizes.forEach((s, i) => {
		const e = 6 + 16 * i;
		head[e] = s >= 256 ? 0 : s;
		head[e + 1] = s >= 256 ? 0 : s;
		head.writeUInt16LE(1, e + 4);
		head.writeUInt16LE(32, e + 6);
		head.writeUInt32LE(images[i].length, e + 8);
		head.writeUInt32LE(offset, e + 12);
		offset += images[i].length;
	});
	return Buffer.concat([head, ...images]);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE} ${TILE}">
	<!-- omp mark from oh-my-pi assets/icon.svg (MIT), on a dark tile -->
	<rect width="${TILE}" height="${TILE}" rx="28" fill="#0d0d0d"/>
	<g transform="translate(${OX} ${OY}) scale(${SCALE})">
		<rect x="10" y="8" width="100" height="12" rx="2" fill="#fafafa"/>
		<rect x="25" y="20" width="12" height="62" rx="2" fill="#fafafa"/>
		<rect x="75" y="20" width="12" height="45" rx="2" fill="#fafafa"/>
		<rect x="71" y="55" width="20" height="16" rx="3" fill="#f97316"/>
		<rect x="76" y="59" width="3" height="8" rx="1" fill="#0d0d0d"/>
		<rect x="82" y="59" width="3" height="8" rx="1" fill="#0d0d0d"/>
		<circle cx="18" cy="14" r="2" fill="#f97316" opacity="0.8"/>
		<circle cx="102" cy="14" r="2" fill="#f97316" opacity="0.8"/>
	</g>
</svg>
`;

fs.mkdirSync(path.join(root, "public"), { recursive: true });
fs.mkdirSync(path.join(root, "electron", "assets"), { recursive: true });
fs.writeFileSync(path.join(root, "public", "icon.svg"), svg);
fs.writeFileSync(path.join(root, "public", "icon-192.png"), png(192));
fs.writeFileSync(path.join(root, "electron", "assets", "icon.png"), png(512));
fs.writeFileSync(path.join(root, "electron", "assets", "icon.ico"), ico([16, 24, 32, 48, 64, 128, 256]));
console.log("icons written: public/icon.svg, public/icon-192.png, electron/assets/icon.png, electron/assets/icon.ico");
