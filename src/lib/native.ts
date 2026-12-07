// Bridge to the Android app's shell, when the UI runs inside it.
//
// The shell exposes `OmpNative` to every frame of its WebView, including the sandboxed
// frames that render model-written artifacts. To keep those from calling it, the shell
// also hands the top-level page a random key (`__ompKey`) that sandboxed frames cannot
// read, and ignores calls that do not carry it.

interface RawBridge {
	notify(key: string, title: string, body: string, tag: string): void;
	canNotify(key: string): boolean;
	requestNotifications(key: string): void;
	setKeepAlive(key: string, on: boolean): void;
	getKeepAlive(key: string): boolean;
	setBars(key: string, dark: boolean, color: string): void;
	disconnect(key: string): void;
	version(): string;
}

export interface NativeApp {
	notify(title: string, body: string, tag: string): void;
	canNotify(): boolean;
	requestNotifications(): void;
	setKeepAlive(on: boolean): void;
	getKeepAlive(): boolean;
	setBars(dark: boolean, color: string): void;
	/** Forgets this PC and returns to the app's connect screen. */
	disconnect(): void;
	version(): string;
}

export function native(): NativeApp | null {
	const w = window as unknown as { OmpNative?: RawBridge; __ompKey?: string };
	const raw = w.OmpNative;
	const key = w.__ompKey;
	if (!raw || !key) return null;
	return {
		notify: (title, body, tag) => raw.notify(key, title, body, tag),
		canNotify: () => raw.canNotify(key),
		requestNotifications: () => raw.requestNotifications(key),
		setKeepAlive: on => raw.setKeepAlive(key, on),
		getKeepAlive: () => raw.getKeepAlive(key),
		setBars: (dark, color) => raw.setBars(key, dark, color),
		disconnect: () => raw.disconnect(key),
		version: () => raw.version(),
	};
}

export const inNativeApp = (): boolean => !!(window as unknown as { OmpNative?: unknown }).OmpNative;
