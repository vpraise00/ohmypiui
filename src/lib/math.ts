import katex from "katex";
import "katex/dist/katex.min.css";
import { marked } from "marked";

// Models write maths as LaTeX: `$$…$$` or `\[…\]` on its own, `$…$` or `\(…\)` inside a sentence.
// Without this, marked shows the source (and eats the backslashes of `\(` and `\[`).

function render(tex: string, display: boolean): string {
	try {
		return katex.renderToString(tex, { displayMode: display, throwOnError: false, output: "html", strict: "ignore", trust: false });
	} catch {
		const escaped = tex.replace(/[&<>]/g, c => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
		return `<code>${escaped}</code>`;
	}
}

marked.use({
	extensions: [
		{
			name: "mathBlock",
			level: "block",
			start(src: string) {
				const m = /(?:^|\n) {0,3}(?:\$\$|\\\[)/.exec(src);
				return m ? m.index + (m[0].startsWith("\n") ? 1 : 0) : undefined;
			},
			tokenizer(src: string) {
				const m = /^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n+|$)/.exec(src);
				if (!m) return undefined;
				return { type: "mathBlock", raw: m[0], text: (m[1] ?? m[2]).trim() };
			},
			renderer(token) {
				return `<div class="math-block">${render(token.text, true)}</div>\n`;
			},
		},
		{
			name: "mathInline",
			level: "inline",
			start(src: string) {
				const i = src.search(/\$|\\\(|\\\[/);
				return i < 0 ? undefined : i;
			},
			tokenizer(src: string) {
				let m = /^\$\$([^\n]+?)\$\$/.exec(src) ?? /^\\\[([\s\S]+?)\\\]/.exec(src);
				if (m) return { type: "mathInline", raw: m[0], text: m[1].trim(), display: true };
				m = /^\\\(([\s\S]+?)\\\)/.exec(src);
				if (m) return { type: "mathInline", raw: m[0], text: m[1].trim(), display: false };
				// A lone dollar is money far more often than maths: the formula must hug both dollars,
				// and the closing one must not run into a digit ("$5 and $10").
				m = /^\$(?![\s$])((?:\\[\s\S]|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(src);
				if (m) return { type: "mathInline", raw: m[0], text: m[1], display: false };
				return undefined;
			},
			renderer(token) {
				return render(token.text, !!token.display);
			},
		},
	],
});

/** Copies text; also where the page is not a secure context (a phone on the home network), which has no clipboard API. */
export async function copyText(text: string): Promise<boolean> {
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {}
	const area = document.createElement("textarea");
	area.value = text;
	area.setAttribute("readonly", "");
	area.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
	document.body.append(area);
	area.select();
	let ok = false;
	try {
		ok = document.execCommand("copy");
	} catch {}
	area.remove();
	return ok;
}
