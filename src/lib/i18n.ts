/// <reference types="vite/client" />
// Interface languages. Korean is the source language: every call site passes the Korean text,
// which is also the lookup key, so a missing translation falls back to something readable.
//   t("계정 {n}개", { n: 3 })
// Translations live in src/i18n/*.json as { "<한국어>": { "en": "…", "ja": "…", "zh": "…" } }.

export const LANGS = [
	{ id: "ko", label: "한국어" },
	{ id: "en", label: "English" },
	{ id: "ja", label: "日本語" },
	{ id: "zh", label: "简体中文" },
] as const;
export type Lang = (typeof LANGS)[number]["id"];
export type LangPref = Lang | "auto";

type Entry = Partial<Record<Exclude<Lang, "ko">, string>>;
const dict: Record<string, Entry> = {};
for (const part of Object.values(import.meta.glob("../i18n/*.json", { eager: true, import: "default" }) as Record<string, Record<string, Entry>>)) Object.assign(dict, part);

let lang: Lang = "ko";

/** "auto" follows the browser, falling back to English for languages we do not have. */
export function resolveLang(pref: LangPref | undefined): Lang {
	if (pref && pref !== "auto") return pref;
	const nav = (typeof navigator !== "undefined" ? navigator.language : "ko").toLowerCase();
	return (LANGS.find(l => nav.startsWith(l.id))?.id ?? "en") as Lang;
}

export function setLang(pref: LangPref | undefined): Lang {
	lang = resolveLang(pref);
	if (typeof document !== "undefined") document.documentElement.lang = lang === "zh" ? "zh-CN" : lang;
	return lang;
}

export const currentLang = (): Lang => lang;

/** BCP 47 tag for dates and numbers. */
export const locale = (): string => ({ ko: "ko-KR", en: "en-US", ja: "ja-JP", zh: "zh-CN" })[lang];

export function t(ko: string, vars?: Record<string, string | number>): string {
	const text = lang === "ko" ? ko : (dict[ko]?.[lang] ?? dict[ko]?.en ?? ko);
	return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}
