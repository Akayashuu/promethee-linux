/**
 * Patch definitions for Promethee's main-process bundles.
 *
 * The bundles are minified and their identifiers are regenerated on every
 * upstream build, so every anchor matches on structure (the shape of a platform
 * check, the name of a public API method) and never on a local name.
 *
 * Each patch is a pure (source) => [source, siteCount] transform so the anchors
 * can be exercised against fixtures without a real bundle. See anchors.test.mjs.
 */

/** Where a patch should be applied. */
export const TARGET = {
	/** The single largest index-*.js, the main-process bundle. */
	MAIN: "main",
	/** Every .js in .vite/build. */
	ALL: "all",
};

/**
 * Injected snippets. Upstream's bundles are minified, but there is no reason for
 * our own additions to be: they stay readable in a devtools view of the shipped
 * app. Each is a single line so it can be spliced anywhere without ASI hazards.
 */
const LINUX_BRANCH =
	'if (process.platform === "linux") return globalThis.__prometheeLinuxActiveWindow();';
const UPDATER_GUARD = 'if (process.platform === "linux") return false;';
const OPAQUE_PLATFORMS = '(process.platform === "win32" || process.platform === "linux")';

/** The file the session shim writes, and the one string only it contains. */
const SESSION_MARKER = "linux-session-mirror.json";
/** The global the window-naming shim publishes, and nothing else mentions. */
const OVERLAY_MARKER = "__prometheeOverlayNames";

export const PATCHES = [
	{
		name: "inject active-window shim",
		target: TARGET.MAIN,
		required: true,
		/**
		 * Prepends the shim. `shim` is injected by the caller so this module
		 * stays free of filesystem access and remains trivially testable.
		 */
		apply(source, { shim = "" } = {}) {
			if (source.includes("__prometheeLinuxActiveWindow")) return [source, 0];
			return [`${shim}\n${source}`, 1];
		},
	},

	{
		name: "inject control socket",
		target: TARGET.MAIN,
		required: true,
		/**
		 * Also a prepend, and it has to stay one: the shim wraps ipcMain.handle,
		 * so it is only useful if it runs before the bundle registers anything.
		 */
		apply(source, { controlShim = "" } = {}) {
			if (source.includes("__prometheeControl")) return [source, 0];
			return [`${controlShim}\n${source}`, 1];
		},
	},

	{
		name: "inject overlay window names",
		target: TARGET.MAIN,
		// A rule can still be written by hand against class and size, so an
		// unnamed window is a worse app, not a broken one.
		required: false,
		/**
		 * Another prepend, and it has to be one: it names windows from
		 * `browser-window-created`, so it is only useful if it is listening
		 * before the app opens its first window.
		 */
		apply(source, { overlayShim = "" } = {}) {
			if (source.includes(OVERLAY_MARKER)) return [source, 0];
			return [`${overlayShim}\n${source}`, 1];
		},
	},

	{
		name: "inject session persistence",
		target: TARGET.MAIN,
		required: true,
		/**
		 * Listed last of the three prepends, so it ends up outermost and runs
		 * first. That order is the point: it restores the auth files before any
		 * of the bundle's own module initialisers can look for them and conclude
		 * this is a fresh install.
		 */
		apply(source, { sessionShim = "" } = {}) {
			// The mirror's filename, not its global: the control shim reads
			// __prometheeSessionMirror to log whether a session came back, so that
			// name is in the bundle one prepend before this patch ever runs.
			if (source.includes(SESSION_MARKER)) return [source, 0];
			return [`${sessionShim}\n${source}`, 1];
		},
	},

	{
		name: "linux branch in activeWindow dispatcher",
		target: TARGET.MAIN,
		required: true,
		/**
		 * Upstream:
		 *   async function Aw(e={}){if(process.platform==="win32")return Iqe(e);
		 *                           if(process.platform!=="darwin")return null; ...}
		 *
		 * Two consecutive platform checks in that exact order are the signature;
		 * the identifiers around them are not.
		 */
		apply(source) {
			const re =
				/(async function [\w$]+\([\w$]+=\{\}\)\{if\(process\.platform==="win32"\)return [\w$]+\([\w$]+\);)(if\(process\.platform!=="darwin"\)return null;)/g;
			let count = 0;
			const out = source.replace(re, (_m, head, tail) => {
				count += 1;
				return `${head}${LINUX_BRANCH}${tail}`;
			});
			return [out, count];
		},
	},

	{
		name: "opaque main window",
		target: TARGET.MAIN,
		// The app still tracks, still runs sessions, still shows its HUD; only its
		// own window is unreadable. Not worth aborting a build over.
		required: false,
		/**
		 * Upstream:
		 *   ...process.platform==="win32"
		 *     ?{transparent:!1,backgroundColor:"#1D1D1D"}
		 *     :{transparent:!0,vibrancy:"under-window",visualEffectState:…}
		 *
		 * There are two branches for three platforms, so Linux takes the macOS one:
		 * a transparent window whose background is painted by the vibrancy layer.
		 * On Linux `vibrancy` is a silent no-op and the page paints no background
		 * of its own (`html,body,#root{background:0 0}`), so nothing fills the
		 * window and it comes up see-through.
		 *
		 * Widening the condition rather than rewriting the branch keeps macOS on
		 * the exact object upstream wrote, including whatever it becomes later.
		 * The vibrancy branch is the anchor: it is the one spread in the bundle
		 * that switches window translucency on platform.
		 */
		apply(source) {
			const re =
				/\.\.\.process\.platform==="win32"\?(\{transparent:!1,backgroundColor:"[^"]*"\}):(\{transparent:!0,vibrancy:"under-window")/g;
			let count = 0;
			const out = source.replace(re, (_m, opaque, translucent) => {
				count += 1;
				return `...${OPAQUE_PLATFORMS}?${opaque}:${translucent}`;
			});
			return [out, count];
		},
	},

	{
		name: "broken stdio guard",
		target: TARGET.MAIN,
		required: false,
		apply(source) {
			const re =
				/(function [\w$]+\(([\w$]+),[\w$]+\)\{if\()\2\.platform!=="win32"(\)return\{installed:!1,brokenAtStart:\[\]\};)/g;
			let count = 0;
			const out = source.replace(re, (_m, head, proc, tail) => {
				count += 1;
				return `${head}${proc}.platform!=="win32"&&${proc}.platform!=="linux"${tail}`;
			});
			return [out, count];
		},
	},

	{
		name: "disable auto-updater",
		target: TARGET.ALL,
		// Cosmetic: without it the UI shows an update error, nothing breaks.
		required: false,
		/**
		 * electron-updater's Linux path hard-requires an APPIMAGE env var and
		 * throws ERR_UPDATER_OLD_FILE_NOT_FOUND without one. There is no Linux
		 * release channel anyway, so answer its own guard with false.
		 */
		apply(source) {
			const re = /(isUpdaterActive\(\)\s*\{)(?! ?if \(process\.platform === "linux"\))/g;
			let count = 0;
			const out = source.replace(re, (_m, head) => {
				count += 1;
				return `${head}${UPDATER_GUARD}`;
			});
			return [out, count];
		},
	},
];
