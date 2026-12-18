#!/usr/bin/env node
/**
 * Exercises the patch anchors against synthetic fixtures.
 *
 *   node scripts/anchors.test.mjs
 *
 * Promethee's real bundle can't be committed, so the fixtures reproduce the
 * minified shapes the anchors target, including renamed identifiers, which is
 * exactly what changes between upstream builds. If a refactor makes an anchor
 * too strict (or too loose), this catches it without needing a copy of the app.
 */

import assert from "node:assert/strict";
import { PATCHES } from "./patches.mjs";

const patchByName = (name) => {
	const found = PATCHES.find((p) => p.name === name);
	assert.ok(found, `no patch named ${name}`);
	return found;
};

let passed = 0;
let failed = 0;

function test(label, fn) {
	try {
		fn();
		passed += 1;
		console.log(`  ok    ${label}`);
	} catch (err) {
		failed += 1;
		console.error(`  FAIL  ${label}\n        ${err.message}`);
	}
}

// ---------------------------------------------------------------------------

console.log("active-window dispatcher");

const dispatcher = patchByName("linux branch in activeWindow dispatcher");

// Minified exactly as upstream emits it, at 1.3.36.
const REAL_SHAPE =
	'async function WD(e={}){if(process.platform==="win32")return F$t(e);' +
	'if(process.platform!=="darwin")return null;const t=x$t();if(!t)return null;}';

test("matches the upstream shape", () => {
	const [out, count] = dispatcher.apply(REAL_SHAPE);
	assert.equal(count, 1);
	assert.match(
		out,
		/if \(process\.platform === "linux"\) return globalThis\.__prometheeLinuxActiveWindow\(\);/,
	);
});

test("linux branch precedes the darwin fallthrough", () => {
	const [out] = dispatcher.apply(REAL_SHAPE);
	// Order matters: after the darwin check, `return null` already won.
	assert.ok(out.indexOf('"linux"') < out.indexOf('!=="darwin"'));
});

test("survives renamed identifiers", () => {
	const renamed = REAL_SHAPE.replace(/wR/g, "Zq9")
		.replace(/Eze/g, "b7X")
		.replace(/\be=/g, "n=")
		.replace(/\(e\)/g, "(n)");
	const [, count] = dispatcher.apply(renamed);
	assert.equal(count, 1);
});

test("ignores an unrelated platform check", () => {
	const unrelated = 'function f(){if(process.platform==="win32")return 1;return 2;}';
	const [, count] = dispatcher.apply(unrelated);
	assert.equal(count, 0);
});

test("is idempotent enough to not double-patch a patched bundle", () => {
	const [once] = dispatcher.apply(REAL_SHAPE);
	const [twice, count] = dispatcher.apply(once);
	assert.equal(count, 0, "already-patched source should no longer match");
	assert.equal(twice, once);
});

// ---------------------------------------------------------------------------

console.log("shim injection");

const inject = patchByName("inject active-window shim");

test("prepends the shim", () => {
	const [out, count] = inject.apply("const a=1;", { shim: "/*SHIM*/" });
	assert.equal(count, 1);
	assert.ok(out.startsWith("/*SHIM*/"));
});

test("refuses to inject twice", () => {
	const [once] = inject.apply("const a=1;", { shim: "globalThis.__prometheeLinuxActiveWindow=0;" });
	const [, count] = inject.apply(once, { shim: "globalThis.__prometheeLinuxActiveWindow=0;" });
	assert.equal(count, 0);
});

// ---------------------------------------------------------------------------

console.log("control socket injection");

const control = patchByName("inject control socket");

test("prepends the control shim", () => {
	const [out, count] = control.apply("const a=1;", { controlShim: "/*CONTROL*/" });
	assert.equal(count, 1);
	assert.ok(out.startsWith("/*CONTROL*/"));
});

test("stays ahead of the bundle so it can wrap ipcMain.handle", () => {
	const [out] = control.apply("ipcMain.handle('x',f);", { controlShim: "/*CONTROL*/" });
	assert.ok(out.indexOf("/*CONTROL*/") < out.indexOf("ipcMain.handle"));
});

test("refuses to inject twice", () => {
	const [once] = control.apply("const a=1;", { controlShim: "globalThis.__prometheeControl=0;" });
	const [, count] = control.apply(once, { controlShim: "globalThis.__prometheeControl=0;" });
	assert.equal(count, 0);
});

// ---------------------------------------------------------------------------

console.log("overlay window name injection");

const overlay = patchByName("inject overlay window names");

test("prepends the naming shim", () => {
	const [out, count] = overlay.apply("const a=1;", { overlayShim: "/*OVERLAY*/" });
	assert.equal(count, 1);
	assert.ok(out.startsWith("/*OVERLAY*/"));
});

test("stays ahead of the bundle so it hears about the first window", () => {
	const [out] = overlay.apply("app.on('browser-window-created',f);", {
		overlayShim: "/*OVERLAY*/",
	});
	assert.ok(out.indexOf("/*OVERLAY*/") < out.indexOf("browser-window-created"));
});

test("refuses to inject twice", () => {
	const shim = "globalThis.__prometheeOverlayNames = {};";
	const [once] = overlay.apply("const a=1;", { overlayShim: shim });
	const [, count] = overlay.apply(once, { overlayShim: shim });
	assert.equal(count, 0);
});

test("is not required, an untiled window is not worth failing a build over", () => {
	assert.equal(overlay.required, false);
});

// ---------------------------------------------------------------------------

console.log("session persistence injection");

const session = patchByName("inject session persistence");

test("prepends the session shim", () => {
	const [out, count] = session.apply("const a=1;", { sessionShim: "/*SESSION*/" });
	assert.equal(count, 1);
	assert.ok(out.startsWith("/*SESSION*/"));
});

test("runs before the control shim, so the auth files are back before anything reads them", () => {
	// Prepends stack: the later a patch is listed, the earlier it runs.
	const order = PATCHES.map((p) => p.name);
	assert.ok(
		order.indexOf("inject session persistence") > order.indexOf("inject control socket"),
		"session persistence must be listed after the control socket",
	);
});

test("refuses to inject twice", () => {
	const shim = 'const MIRROR = "linux-session-mirror.json";';
	const [once] = session.apply("const a=1;", { sessionShim: shim });
	const [, count] = session.apply(once, { sessionShim: shim });
	assert.equal(count, 0);
});

test("is not fooled by the control shim reading its global", () => {
	// promethee-control.js logs __prometheeSessionMirror?.restored, and it is
	// prepended first, so the global's name alone cannot mean "already injected".
	const [, count] = session.apply("globalThis.__prometheeSessionMirror?.restored;", {
		sessionShim: "/*SESSION*/",
	});
	assert.equal(count, 1);
});

test("is required, a silent logout is a broken build", () => {
	assert.equal(session.required, true);
});

// ---------------------------------------------------------------------------

console.log("opaque main window");

const opaque = patchByName("opaque main window");

// Minified exactly as upstream emits it, at 1.3.36.
const WINDOW_SHAPE =
	"Z=new b.BrowserWindow({width:c.width,height:c.height,minWidth:720,minHeight:600," +
	"x:c.x,y:c.y,show:!1,frame:!1," +
	'titleBarStyle:"hiddenInset",trafficLightPosition:{x:13,y:9},' +
	'...process.platform==="win32"?{transparent:!1,backgroundColor:"#1D1D1D"}:' +
	'{transparent:!0,vibrancy:"under-window",visualEffectState:"followsWindowActiveState"},' +
	'appearance:"dark",hasShadow:!0,movable:!0,skipTaskbar:!1,title:"Promethee",' +
	"visibleOnAllWorkspaces:!0});";

test("matches the upstream shape", () => {
	const [out, count] = opaque.apply(WINDOW_SHAPE);
	assert.equal(count, 1);
	assert.match(out, /\(process\.platform === "win32" \|\| process\.platform === "linux"\)\?/);
});

test("leaves the darwin branch untouched", () => {
	const [out] = opaque.apply(WINDOW_SHAPE);
	assert.ok(out.includes('{transparent:!0,vibrancy:"under-window",visualEffectState:'));
});

test("survives a different background colour", () => {
	const recoloured = WINDOW_SHAPE.replace("#1D1D1D", "#101014");
	const [out, count] = opaque.apply(recoloured);
	assert.equal(count, 1);
	assert.ok(out.includes('backgroundColor:"#101014"'), "keeps upstream's colour");
});

test("ignores a win32 spread that is not the window options", () => {
	const unrelated = '...process.platform==="win32"?{a:1}:{b:2}';
	const [, count] = opaque.apply(unrelated);
	assert.equal(count, 0);
});

test("does not widen the condition twice", () => {
	const [once] = opaque.apply(WINDOW_SHAPE);
	const [twice, count] = opaque.apply(once);
	assert.equal(count, 0);
	assert.equal(twice, once);
});

test("is not required, an unreadable window is not a broken build", () => {
	assert.equal(opaque.required, false);
});

// ---------------------------------------------------------------------------

console.log("broken stdio guard");

const stdioGuard = patchByName("broken stdio guard");

const STDIO_SHAPE =
	'function Cwt(e,t){if(e.platform!=="win32")return{installed:!1,brokenAtStart:[]};' +
	"for(const r of Nwt){const s=t[r];}return{installed:!0,brokenAtStart:n}}";

function installsOn(source, platform) {
	const run = new Function(`const Nwt=[],n=[];${source};return Cwt({platform:"${platform}"},{})`);
	return run().installed;
}

test("installs upstream's guard on linux", () => {
	const [out, count] = stdioGuard.apply(STDIO_SHAPE);
	assert.equal(count, 1);
	assert.equal(installsOn(STDIO_SHAPE, "linux"), false);
	assert.equal(installsOn(out, "linux"), true);
});

test("leaves other platforms as upstream wrote them", () => {
	const [out] = stdioGuard.apply(STDIO_SHAPE);
	assert.equal(installsOn(out, "win32"), true);
	assert.equal(installsOn(out, "darwin"), false);
});

test("ignores an unrelated win32 check", () => {
	const [, count] = stdioGuard.apply('function a(e,t){if(e.platform!=="win32")return null;}');
	assert.equal(count, 0);
});

test("does not widen the check twice", () => {
	const [once] = stdioGuard.apply(STDIO_SHAPE);
	const [twice, count] = stdioGuard.apply(once);
	assert.equal(count, 0);
	assert.equal(twice, once);
});

// ---------------------------------------------------------------------------

console.log("auto-updater");

const updater = patchByName("disable auto-updater");

test("guards isUpdaterActive", () => {
	const [out, count] = updater.apply("isUpdaterActive(){return this._isUpdaterActive}");
	assert.equal(count, 1);
	assert.match(out, /isUpdaterActive\(\)\{if \(process\.platform === "linux"\) return false;/);
});

test("does not stack a second guard on a patched bundle", () => {
	const [once] = updater.apply("isUpdaterActive(){return this._isUpdaterActive}");
	const [twice, count] = updater.apply(once);
	assert.equal(count, 0);
	assert.equal(twice, once);
});

test("is not required, upstream may drop the updater", () => {
	assert.equal(updater.required, false);
});

// ---------------------------------------------------------------------------

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
