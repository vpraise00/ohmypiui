import { useLayoutEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";

// omp's `ask` tool sends its question as one HTML <form> written by the model. The page is never
// inserted as-is: it is rebuilt element by element from an allow-list, so no script, style, event
// handler or link from it reaches this document. The answer follows omp's own form rules
// (vendor/oh-my-pi/packages/coding-agent/src/tools/html-form), because a reply it cannot read fails
// the whole question.

type FormValue = string | number | boolean | string[];

interface ChoiceField {
	kind: "choice";
	name: string;
	multi: boolean;
	inputs: HTMLInputElement[];
	select?: HTMLSelectElement;
	required: boolean;
	/** The free-text "Other" answer added to radio and checkbox groups. */
	other?: HTMLInputElement;
	otherPick?: HTMLInputElement;
}

interface TextField {
	kind: "text";
	name: string;
	el: HTMLInputElement | HTMLTextAreaElement;
	type: string;
	required: boolean;
	min?: number;
	max?: number;
	minLength?: number;
	maxLength?: number;
	pattern?: string;
}

interface Card {
	name: string;
	el: HTMLElement;
	value?: boolean;
}

interface Built {
	root: DocumentFragment;
	fields: (ChoiceField | TextField)[];
	cards: Card[];
}

const SKIPPED = new Set(["script", "style", "button", "iframe", "link", "meta", "noscript", "template", "title", "head", "object", "embed", "audio", "video", "canvas", "base", "frame", "frameset", "applet"]);
const KEPT = new Set([
	"p", "div", "span", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption",
	"pre", "code", "b", "strong", "i", "em", "mark", "u", "s", "small", "sub", "sup", "kbd", "blockquote", "fieldset", "legend", "label", "details", "summary", "figure", "figcaption",
]);
const IGNORED_INPUTS = new Set(["button", "file", "image", "reset", "submit"]);
const TEXT_INPUTS = new Set(["text", "number", "date", "email", "url", "range", "time", "datetime-local", "month", "week", "color", "tel", "search"]);

let formSeq = 0;

function numberAttr(el: Element, name: string): number | undefined {
	const raw = el.getAttribute(name);
	if (raw === null || raw.trim() === "") return undefined;
	const n = Number(raw);
	return Number.isFinite(n) ? n : undefined;
}

function copy(from: Element, to: Element, names: string[]): void {
	for (const n of names) {
		const v = from.getAttribute(n);
		if (v !== null) to.setAttribute(n, v);
	}
}

function build(html: string): Built {
	const parsed = new DOMParser().parseFromString(html, "text/html");
	const source = parsed.querySelector("form") ?? parsed.body;
	const uid = `hf${++formSeq}`;
	const fields: (ChoiceField | TextField)[] = [];
	const cards: Card[] = [];
	const groups = new Map<string, ChoiceField>();
	const root = document.createDocumentFragment();

	const control = (el: Element, out: Node): void => {
		const tag = el.localName;
		const name = el.getAttribute("name") ?? "";
		const required = el.hasAttribute("required");
		const id = el.getAttribute("id");
		if (tag === "select") {
			const select = document.createElement("select");
			select.className = "input hf-control";
			if (el.hasAttribute("multiple")) select.multiple = true;
			for (const o of el.querySelectorAll("option")) {
				const option = document.createElement("option");
				option.textContent = (o.textContent ?? "").replace(/\s+/g, " ").trim();
				const value = o.getAttribute("value");
				if (value !== null) option.setAttribute("value", value);
				if (o.hasAttribute("selected")) option.selected = true;
				if (o.hasAttribute("disabled")) option.disabled = true;
				select.append(option);
			}
			if (select.multiple) select.size = Math.min(Math.max(select.options.length, 2), 8);
			if (id) select.id = `${uid}-${id}`;
			out.appendChild(select);
			fields.push({ kind: "choice", name, multi: select.multiple, inputs: [], select, required });
			return;
		}
		if (tag === "textarea") {
			const area = document.createElement("textarea");
			area.className = "input hf-control hf-area";
			area.value = (el.textContent ?? "").replace(/^\r?\n/, "");
			area.rows = Math.min(numberAttr(el, "rows") ?? 4, 12);
			copy(el, area, ["placeholder"]);
			if (id) area.id = `${uid}-${id}`;
			out.appendChild(area);
			fields.push({ kind: "text", name, el: area, type: "textarea", required, minLength: numberAttr(el, "minlength"), maxLength: numberAttr(el, "maxlength") });
			return;
		}
		const type = (el.getAttribute("type") ?? "text").toLowerCase();
		// Hidden inputs keep the form's own values on omp's side; buttons and file pickers ask nothing.
		if (type === "hidden" || IGNORED_INPUTS.has(type)) return;
		const input = document.createElement("input");
		if (id) input.id = `${uid}-${id}`;
		if (type === "radio" || type === "checkbox") {
			input.type = type;
			// Scoped to this form, so two questions on screen never share a radio group.
			input.name = `${uid}:${name}`;
			copy(el, input, ["value"]);
			if (el.hasAttribute("checked")) input.checked = true;
			if (el.hasAttribute("disabled")) input.disabled = true;
			out.appendChild(input);
			const key = `${type}\0${name}`;
			const group = groups.get(key);
			if (group) {
				group.inputs.push(input);
				group.required ||= required;
				return;
			}
			const field: ChoiceField = { kind: "choice", name, multi: type === "checkbox", inputs: [input], required };
			groups.set(key, field);
			fields.push(field);
			return;
		}
		input.type = TEXT_INPUTS.has(type) ? type : "text";
		input.className = input.type === "range" || input.type === "color" ? "hf-control" : "input hf-control";
		copy(el, input, ["value", "placeholder", "min", "max", "step"]);
		out.appendChild(input);
		fields.push({
			kind: "text",
			name,
			el: input,
			type,
			required,
			min: numberAttr(el, "min"),
			max: numberAttr(el, "max"),
			minLength: numberAttr(el, "minlength"),
			maxLength: numberAttr(el, "maxlength"),
			pattern: el.getAttribute("pattern") ?? undefined,
		});
	};

	const deck = (el: Element, out: Node): void => {
		const box = document.createElement("div");
		box.className = "hf-deck";
		const side = (node: Element, which: "yes" | "no") => node.getAttribute(which)?.replace(/\s+/g, " ").trim() || undefined;
		for (const child of Array.from(el.children)) {
			if (child.localName !== "card") continue;
			const cardEl = document.createElement("div");
			cardEl.className = "hf-card";
			const body = document.createElement("div");
			body.className = "hf-card-body";
			walk(child, body, true);
			const card: Card = { name: child.getAttribute("name") ?? "", el: cardEl };
			const row = document.createElement("div");
			row.className = "hf-card-actions";
			const buttons: [boolean | undefined, HTMLButtonElement][] = [];
			const add = (value: boolean | undefined, label: string) => {
				const b = document.createElement("button");
				b.type = "button";
				b.className = "btn btn-sm";
				b.textContent = label;
				b.addEventListener("click", () => {
					card.value = value;
					for (const [v, other] of buttons) other.classList.toggle("btn-primary", v === value && value !== undefined);
					cardEl.dataset.answer = value === undefined ? "" : String(value);
				});
				buttons.push([value, b]);
				row.append(b);
			};
			add(true, side(child, "yes") ?? side(el, "yes") ?? t("예"));
			add(false, side(child, "no") ?? side(el, "no") ?? t("아니요"));
			add(undefined, t("건너뛰기"));
			cardEl.append(body, row);
			box.append(cardEl);
			cards.push(card);
		}
		out.appendChild(box);
	};

	function walk(node: Node, out: Node, inCard: boolean): void {
		for (const child of Array.from(node.childNodes)) {
			if (child.nodeType === Node.TEXT_NODE) {
				out.appendChild(document.createTextNode(child.textContent ?? ""));
				continue;
			}
			if (child.nodeType !== Node.ELEMENT_NODE) continue;
			const el = child as Element;
			const tag = el.localName;
			if (SKIPPED.has(tag)) continue;
			if (tag === "input" || tag === "select" || tag === "textarea") {
				if (!inCard) control(el, out);
				continue;
			}
			if (tag === "booldeck") {
				if (!inCard) deck(el, out);
				continue;
			}
			if (tag === "svg") {
				// Drawn as a picture, where nothing inside it can run.
				const img = document.createElement("img");
				img.className = "hf-image";
				img.alt = el.getAttribute("aria-label") ?? el.querySelector("title")?.textContent ?? "";
				img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(el))}`;
				out.appendChild(img);
				continue;
			}
			if (tag === "img") {
				const src = (el.getAttribute("src") ?? "").trim();
				const alt = el.getAttribute("alt") ?? "";
				if (/^https?:\/\//i.test(src) || /^data:image\//i.test(src)) {
					const img = document.createElement("img");
					img.className = "hf-image";
					img.alt = alt;
					img.referrerPolicy = "no-referrer";
					img.loading = "lazy";
					img.src = src;
					out.appendChild(img);
				} else {
					const note = document.createElement("span");
					note.className = "hf-image-note";
					note.textContent = alt || src;
					out.appendChild(note);
				}
				continue;
			}
			if (!KEPT.has(tag)) {
				// Unknown wrappers (and links) keep their text only.
				walk(el, out, inCard);
				continue;
			}
			const made = document.createElement(tag);
			if (tag === "td" || tag === "th") copy(el, made, ["colspan", "rowspan"]);
			if (tag === "details" && el.hasAttribute("open")) made.setAttribute("open", "");
			if (tag === "label") {
				const target = el.getAttribute("for");
				if (target) made.setAttribute("for", `${uid}-${target}`);
			}
			if (tag === "ol") copy(el, made, ["start"]);
			out.appendChild(made);
			walk(el, made, inCard);
		}
	}
	walk(source, root, false);

	// Radio and checkbox groups of two or more options take a free-text answer, unless they offer one already.
	const labelOf = (input: HTMLInputElement): HTMLLabelElement | null => input.closest("label") ?? (input.id ? root.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(input.id)}"]`) : null);
	for (const field of fields) {
		if (field.kind !== "choice" || field.select || field.inputs.length < 2 || !field.name) continue;
		if (field.inputs.some(i => /^\s*other\b/i.test(labelOf(i)?.textContent ?? i.getAttribute("value") ?? ""))) continue;
		const last = field.inputs[field.inputs.length - 1];
		const anchor: Element = labelOf(last) ?? last;
		// Inside a table the extra row would break the grid: such groups keep their own options only.
		if (anchor.closest("table")) continue;
		const row = document.createElement("label");
		row.className = "hf-other";
		const text = document.createElement("input");
		text.type = "text";
		text.className = "input input-sm hf-control";
		text.placeholder = t("기타 (직접 입력)");
		if (!field.multi) {
			const pick = document.createElement("input");
			pick.type = "radio";
			pick.name = last.name;
			text.addEventListener("input", () => {
				if (text.value.trim()) pick.checked = true;
			});
			text.addEventListener("focus", () => {
				if (text.value.trim()) pick.checked = true;
			});
			field.otherPick = pick;
			row.append(pick);
		}
		row.append(text);
		field.other = text;
		anchor.after(row);
	}
	return { root, fields, cards };
}

function choiceValue(field: ChoiceField): FormValue | undefined {
	if (field.select) {
		const options = Array.from(field.select.options);
		const picked = options.filter(o => o.selected && !o.disabled).map(o => o.value);
		if (field.multi && options.length > 1) return [...new Set(picked)];
		return picked[0];
	}
	const valueOf = (i: HTMLInputElement) => i.getAttribute("value") ?? "on";
	const values = [...new Set(field.inputs.filter(i => i.checked && !i.disabled).map(valueOf))];
	let typed = field.other && (field.multi || field.otherPick?.checked) ? field.other.value.trim() : "";
	// Text that names an option is that option; one that names a disabled option cannot be sent.
	const same = typed ? field.inputs.find(i => valueOf(i) === typed) : undefined;
	if (same?.disabled) typed = "";
	if (field.multi && field.inputs.length > 1) {
		if (typed && !values.includes(typed)) values.push(typed);
		return values;
	}
	return typed || values[0];
}

function textValue(field: TextField): FormValue {
	const text = field.el.value;
	if ((field.type === "number" || field.type === "range") && text.trim() !== "") {
		const n = Number(text);
		if (Number.isFinite(n)) return n;
	}
	return text;
}

function collect(built: Built): Record<string, FormValue> {
	const data: Record<string, FormValue> = Object.create(null);
	for (const field of built.fields) {
		if (!field.name) continue;
		const value = field.kind === "choice" ? choiceValue(field) : textValue(field);
		if (value !== undefined) data[field.name] = value;
	}
	for (const card of built.cards) if (card.name && card.value !== undefined) data[card.name] = card.value;
	return data;
}

/** What the form's own rules say is wrong. omp flags these and never refuses them, so they only warn. */
function problems(built: Built): { el: Element; message: string }[] {
	const found: { el: Element; message: string }[] = [];
	for (const field of built.fields) {
		if (!field.name) continue;
		if (field.kind === "choice") {
			const value = choiceValue(field);
			const empty = value === undefined || (Array.isArray(value) && value.length === 0);
			if (field.required && empty) found.push({ el: field.select ?? field.inputs[0], message: t("선택이 필요한 항목이 있습니다.") });
			continue;
		}
		const text = field.el.value;
		const add = (message: string) => found.push({ el: field.el, message });
		if (text.trim() === "") {
			if (field.required) add(t("비워 둘 수 없는 항목이 있습니다."));
			continue;
		}
		if (field.type === "number" || field.type === "range") {
			const n = Number(text);
			if (!Number.isFinite(n)) add(t("숫자를 입력해야 하는 항목이 있습니다."));
			else if (field.min !== undefined && n < field.min) add(t("{n} 이상이어야 합니다.", { n: field.min }));
			else if (field.max !== undefined && n > field.max) add(t("{n} 이하여야 합니다.", { n: field.max }));
		}
		if (field.minLength !== undefined && text.length < field.minLength) add(t("{n}자 이상이어야 합니다.", { n: field.minLength }));
		if (field.maxLength !== undefined && text.length > field.maxLength) add(t("{n}자 이하여야 합니다.", { n: field.maxLength }));
		if (field.type === "email" && !/^[^\s@]+@[^\s@]+$/.test(text)) add(t("이메일 주소 형식이 아닙니다."));
		if (field.type === "url" && !URL.canParse(text)) add(t("전체 URL을 입력해야 합니다."));
		if (field.pattern) {
			let re: RegExp | undefined;
			try {
				re = new RegExp(`^(?:${field.pattern})$`, "v");
			} catch {}
			if (re && !re.test(text)) add(t("요청한 형식과 다른 항목이 있습니다."));
		}
	}
	return found;
}

export function HtmlFormCard({ html, onSubmit, onCancel }: { html: string; onSubmit: (data: Record<string, FormValue>) => void; onCancel: () => void }) {
	const host = useRef<HTMLDivElement>(null);
	const built = useRef<Built | undefined>(undefined);
	const [warnings, setWarnings] = useState<string[]>([]);

	useLayoutEffect(() => {
		const b = build(html);
		built.current = b;
		host.current?.replaceChildren(b.root);
	}, [html]);

	const clear = () => {
		if (!warnings.length) return;
		setWarnings([]);
		for (const el of host.current?.querySelectorAll(".hf-invalid") ?? []) el.classList.remove("hf-invalid");
	};

	const submit = () => {
		const b = built.current;
		if (!b) return;
		// The first press shows what looks wrong; the second sends it anyway.
		if (!warnings.length) {
			const found = problems(b);
			if (found.length) {
				for (const p of found) p.el.classList.add("hf-invalid");
				setWarnings([...new Set(found.map(p => p.message))]);
				(found[0].el as HTMLElement).scrollIntoView({ block: "nearest" });
				return;
			}
		}
		onSubmit(collect(b));
	};

	return (
		<div className="hf-wrap">
			{/* biome-ignore lint/a11y/noStaticElementInteractions: listens for edits of the fields inside */}
			<div
				className="hf"
				ref={host}
				onInput={clear}
				onClick={clear}
				onKeyDown={e => {
					// Enter in a one-line field must not send a half-filled form.
					if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
				}}
			/>
			{warnings.length > 0 && (
				<div className="hf-warnings">
					{warnings.map(w => (
						<div key={w}>{w}</div>
					))}
				</div>
			)}
			<div className="row">
				<button type="button" className="btn btn-primary" onClick={submit}>
					{warnings.length ? t("그대로 보내기") : t("답변 보내기")}
				</button>
				<button type="button" className="btn" onClick={onCancel}>
					{t("건너뛰기")}
				</button>
			</div>
		</div>
	);
}
