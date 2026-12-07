// The artifact tool: registered with omp as a host tool (RPC set_host_tools), so the model has one
// purpose-built way to make standalone deliverables. The GUI reads the call's arguments from the
// conversation, shows the result beside it and keeps every version, so the tool stores nothing.

const DESCRIPTION = `Create or update an artifact: a standalone deliverable the user looks at in a panel beside the conversation and keeps in a library. Use it for a dashboard, report, document, page, interactive demo, visual explanation, chart, diagram or image. Do not use it for short answers, ordinary conversation, or project source files (use the file tools for those).

To revise an artifact, call again with the SAME id and the full new content; every version is kept. After the call, do not repeat the content in chat: say in a sentence or two what it shows or what changed.

type: "html" (pages, dashboards, reports, interactive demos), "markdown" (plain documents), "svg" (one image), "mermaid" (a diagram).

## HTML artifacts

Write one complete document: <!doctype html>, <html lang>, a <title> that names the thing in two to four words, <meta name="viewport" content="width=device-width, initial-scale=1">. No build step, no local file references, no network requests: it runs in a sandboxed frame without network or storage. It must be complete at rest: everything meant to be read is visible on load, with real content and real numbers (never placeholders).

Put <script src="ompui:kit"></script> in <head>. The GUI replaces that tag with a built-in design kit (styles and charts), also in the downloaded file. Build the page from the kit instead of writing your own base CSS; add a small <style> only for what the kit lacks, using its tokens: --bg --surface --surface-2 --border --text --text-2 --text-3 --accent --accent-soft --good --warn --bad (each with -soft) --series-1..6 --radius --font --font-num --font-mono. Light and dark themes are handled by the tokens: never hard-code colors.

Kit structure:
<body><main class="page">            (add "narrow" for a reading document)
  <header class="page-head"><h1>Name <small>context</small></h1><p>One or two sentences: what this is, how to read it.</p></header>
  <section class="section"><h2 class="section-title">Title <small>note</small></h2> ...cards... </section>
</main></body>

Layout: .grid (auto-fit) or .grid.cols-2/.cols-3/.cols-4, children may take .span-2 or .span-all; .row (wrapping flex, add .between); .stack (column).
Card: <div class="card"><div class="card-head"><h3>Title <small>unit</small></h3><p>optional note</p></div><div class="card-body">…</div><div class="card-foot">optional</div></div>
Stat tile: <div class="stat"><div class="stat-head"><b>Label</b><span>scope</span></div><div class="stat-main"><div class="stat-value">65<small>%</small></div><div class="stat-note">what the number is · 65/100</div></div><div class="stat-foot"><div><span>Baseline</span><b>26%</b></div><div><span>Other</span><b>76%</b></div></div></div>   (.stat.compact for a small left-aligned tile)
Status: <span class="pill good|warn|bad|accent">text</span>; <div class="callout good|warn|bad">…</div>; <div class="meter good|warn|bad"><i style="width:62%"></i></div>; <dl class="kv"><dt>Key</dt><dd>Value</dd></dl>; .up/.down for deltas.
Table: <div class="table-wrap"><table class="table"><thead>…</thead><tbody>…</tbody></table></div>, class "r" on numeric cells.
Text: .prose for long-form writing, .muted, .faint, .num (tabular digits), .mono.
Controls: .btn (.primary), .input, tabs: <div class="tabs" data-tabs><button data-tab="a">A</button><button data-tab="b">B</button></div> shows the element with data-panel="a" and hides the others.

Charts: <div class="chart" data-chart='JSON'></div> inside a card-body, or Kit.chart(element, spec) from script (returns {update(spec)}). Spec:
{"type":"line"|"area"|"bar"|"donut", "x":["label",…], "series":[{"name":"…","data":[1,2,null,…],"color":"var(--series-2)","dashed":false,"thin":false}], "refs":[{"value":79,"name":"Baseline","label":"Baseline 79%"}], "unit":"%", "yMin":0, "yMax":100, "height":300, "labels":true, "notes":["extra tooltip line per x",…], "legend":true}
Donut: {"type":"donut","items":[{"name":"A","value":3}],"unit":"","center":"12"}.
Charts draw gridlines, value labels, a legend, reference lines and a hover tooltip themselves, and redraw on their own when their width changes, so a chart inside a hidden tab panel needs no code: it draws when its tab opens.Use null for a missing point. One scale per chart; put measures with different units in separate charts. In a data-chart attribute use single quotes around the JSON and write ' inside text as &#39;.

Pictures, video and audio: name a file in the project folder by its path, relative to the project folder (or absolute): <img src="plots/loss.png" alt="…">, <video src="runs/episode_12.mp4" controls muted playsinline></video>, <audio src="out/sample.wav" controls></audio>. The GUI makes those files reachable for the page; nothing else on disk is, and nothing on the internet. Supported: png jpg gif webp svg bmp avif, mp4 webm mov, mp3 wav ogg m4a flac. So to show a result, first produce the file with your tools (save the plot, render the frame, record the rollout), then show it in the artifact; do not paste base64 data unless the image is tiny. Always give img an alt and video the controls attribute. Kit helpers: <figure class="figure"><img …><figcaption><b>Label</b> what it shows</figcaption></figure>; <div class="gallery"> (add "large" or "contain") of figures for many images or clips; <div class="compare"> for two side by side (before/after, baseline/ours).
More kit pieces: <ol class="steps"><li><div>…</div></li></ol> for a procedure, <pre><code>…</code></pre> for code, <details><summary>…</summary>…</details> for optional detail.
Interactive pages: scripts run, so controls, filters, sortable tables, sliders, canvas drawing, simulations and small games all work; keep state in memory. Not available inside the frame: network requests (fetch, CDN scripts, web fonts, remote images), localStorage and cookies, alert/confirm/prompt, downloads, form submission to a server, and opening new windows. Put data the page needs directly in the page as a JSON literal.

When to use an artifact while working: to present results the user will want to look at rather than read as text (experiment results with their plots and videos, a comparison of options, a status report after a long task, an analysis with charts, a design or diagram, a walkthrough of a change). Prefer one well-organised artifact, updated as results come in, over several small ones.

Design, for dashboards and reports:
- Summary before detail: open with the few numbers that are the point (stat tiles), then the main chart at full width, then supporting charts side by side, then tables and notes.
- Every number carries its unit and what it is compared with. Show the comparison (baseline, target, previous) in the tile foot or as a chart reference line.
- Encode state in form as well as numbers: a pill for status, color only for meaning (good/warn/bad), the accent for the main series.
- Name things by what the reader recognizes; label series and axes in the user's language; keep titles short and specific. No emoji as decoration, no filler text, no lorem ipsum.
- Works at phone width: grids collapse on their own; do not set fixed widths.

## Other types
markdown: a well-structured document (headings, lists, tables). svg: one complete <svg> with a viewBox. mermaid: diagram source only, no code fence.`;

export const ARTIFACT_TOOL = {
	name: "artifact",
	label: "Artifact",
	description: DESCRIPTION,
	loadMode: "essential",
	parameters: {
		type: "object",
		properties: {
			id: { type: "string", description: "Stable identifier in kebab-case, e.g. sales-dashboard. Reuse it to update the same artifact." },
			title: { type: "string", description: "Short human-readable name, two to five words." },
			type: { type: "string", enum: ["html", "markdown", "svg", "mermaid"], description: "Kind of content." },
			content: { type: "string", description: "The full content of the artifact." },
		},
		required: ["id", "title", "type", "content"],
		additionalProperties: false,
	},
} as const;

/** What the model is told after a call: confirmation, or what to fix. */
export function artifactToolResult(args: any): { text: string; isError?: boolean } {
	const content = typeof args?.content === "string" ? args.content : "";
	if (!content.trim() || typeof args?.id !== "string") return { text: "The artifact needs an id and non-empty content.", isError: true };
	const problems: string[] = [];
	if (args.type === "html") {
		if (!/<html[\s>]/i.test(content)) problems.push("content is not a complete HTML document");
		if (!/<title[^>]*>[^<]+<\/title>/i.test(content)) problems.push("the document has no <title>");
		if (/<(script|link)[^>]+(src|href)=["']https?:/i.test(content)) problems.push('it loads files from the network, which the sandboxed frame blocks: use the built-in kit (<script src="ompui:kit"></script>) or inline the code');
	}
	const title = String(args.title || args.id);
	if (problems.length) return { text: `Artifact "${title}" (${args.id}) is shown, but: ${problems.join("; ")}. Call the tool again with the same id to fix it.` };
	return { text: `Artifact "${title}" (${args.id}, ${args.type}, ${content.split("\n").length} lines) is now shown to the user and saved in their library. Do not repeat its content.` };
}
