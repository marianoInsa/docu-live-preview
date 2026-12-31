/* global window, document, MutationObserver */
import { spawn, spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createLargeDocument, DOC_SIZES, DOC_VARIANTS } from './large-doc-fixture.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Map(process.argv.slice(2).map((arg) => {
    const [key, ...rest] = arg.replace(/^--/, '').split('=');
    return [key, rest.length ? rest.join('=') : 'true'];
}));
const runs = Number(args.get('runs') || 1);
const sizes = (args.get('sizes') || DOC_SIZES.join(','))
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value) && value > 0);
const port = Number(args.get('port') || 4174);
const withMath = args.get('no-math') !== 'true';
const build = args.get('no-build') !== 'true';
const jsonPath = args.get('json') ? resolve(root, args.get('json')) : null;
const variants = args.get('all-variants') === 'true'
    ? [...DOC_VARIANTS]
    : (args.get('variants') || 'default')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
for (const variant of variants) {
    if (!DOC_VARIANTS.includes(variant)) {
        throw new Error(`Unknown variant "${variant}". Expected one of: ${DOC_VARIANTS.join(', ')}`);
    }
}
if (variants.length === 0) {
    throw new Error(`At least one variant is required. Expected one of: ${DOC_VARIANTS.join(', ')}`);
}

function runCommand(command, commandArgs, options = {}) {
    const result = spawnSync(command, commandArgs, {
        cwd: root,
        encoding: 'utf8',
        ...options,
    });
    if (result.status !== 0) {
        if (result.stdout) console.error(result.stdout);
        if (result.stderr) console.error(result.stderr);
        throw new Error(`${command} ${commandArgs.join(' ')} failed with status ${result.status}`);
    }
}

async function waitForServer(url, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url);
            if (response.ok) return;
        } catch {
            // server still starting
        }
        await new Promise((resolveWait) => setTimeout(resolveWait, 150));
    }
    throw new Error(`Server did not start at ${url}`);
}

async function installSampler(page) {
    await page.addInitScript(() => {
        const win = /** @type {any} */ (window);
        const state = {
            longTasks: [],
            lagSamples: [],
            lagMaxMs: 0,
            lagTotalMs: 0,
            sampling: false,
            timer: null,
            lastTick: 0,
        };
        const p95 = (values) => {
            if (!values.length) return 0;
            const sorted = [...values].sort((a, b) => a - b);
            const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
            return sorted[index];
        };
        const tick = () => {
            if (!state.sampling) return;
            const now = performance.now();
            const gap = Math.max(0, now - state.lastTick - 10);
            state.lagSamples.push(gap);
            if (gap > 0) {
                state.lagMaxMs = Math.max(state.lagMaxMs, gap);
                state.lagTotalMs += gap;
            }
            state.lastTick = now;
            state.timer = setTimeout(tick, 10);
        };
        const observer = new PerformanceObserver((list) => {
            if (!state.sampling) return;
            for (const entry of list.getEntries()) {
                state.longTasks.push({ startTime: entry.startTime, duration: entry.duration });
            }
        });
        observer.observe({ entryTypes: ['longtask'] });
        win.__bench = {
            start() {
                state.longTasks = [];
                state.lagSamples = [];
                state.lagMaxMs = 0;
                state.lagTotalMs = 0;
                state.sampling = true;
                state.lastTick = performance.now();
                clearTimeout(state.timer);
                state.timer = setTimeout(tick, 10);
            },
            stop() {
                state.sampling = false;
                clearTimeout(state.timer);
            },
            read() {
                return {
                    maxEventLoopLagMs: state.lagMaxMs,
                    p95EventLoopLagMs: p95(state.lagSamples),
                    totalEventLoopLagMs: state.lagTotalMs,
                    maxLongTaskMs: state.longTasks.reduce((max, entry) => Math.max(max, entry.duration), 0),
                    p95LongTaskMs: p95(state.longTasks.map((entry) => entry.duration)),
                    totalLongTaskMs: state.longTasks.reduce((sum, entry) => sum + entry.duration, 0),
                    longTaskCount: state.longTasks.length,
                };
            },
            status() {
                const el = /** @type {any} */ (document.querySelector('#validation-status'));
                return el && !el.hidden ? el.textContent : '';
            },
            sentinelPresent(sentinel) {
                const output = document.querySelector('#output');
                return Boolean(output && output.textContent.includes(sentinel));
            },
        };
    });
}

async function measureRun(browser, baseUrl, size, variant = 'default') {
    const { markdown, sentinel, expectedValidationStatus } = createLargeDocument(size, { inlineMath: withMath, variant });
    const context = await browser.newContext({
        viewport: { width: 1400, height: 900 },
        permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.addInitScript(() => {
        window.localStorage.setItem('com.doculivepreview:problems_settings', 'true');
    });
    await installSampler(page);
    await page.goto(baseUrl, { waitUntil: 'load' });
    await page.locator('#editor').waitFor({ state: 'visible', timeout: 30000 });
    await page.locator('#output h1').first().waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForTimeout(300);

    await page.evaluate((value) => navigator.clipboard.writeText(value), markdown);
    await page.locator('#editor').click({ position: { x: 80, y: 30 } });
    await page.locator('.cm-editor').waitFor({ state: 'visible', timeout: 30000 });
    await page.keyboard.press('Control+A');

    await page.evaluate(({ targetSentinel, targetStatus }) => {
        const win = /** @type {any} */ (window);
        const watch = {
            start: performance.now(),
            renderAt: null,
            statusAt: null,
        };
        const output = document.querySelector('#output');
        const status = /** @type {any} */ (document.querySelector('#validation-status'));
        const check = () => {
            const now = performance.now();
            if (watch.renderAt === null && output?.textContent.includes(targetSentinel)) {
                watch.renderAt = now;
            }
            if (watch.statusAt === null && status && !status.hidden && status.textContent === targetStatus) {
                watch.statusAt = now;
            }
        };
        const observer = new MutationObserver(check);
        observer.observe(/** @type {Node} */ (output), { childList: true, subtree: true, characterData: true, attributes: true });
        observer.observe(status, { childList: true, subtree: true, characterData: true, attributes: true });
        win.__benchWatch = watch;
        win.__bench.start();
        check();
    }, { targetSentinel: sentinel, targetStatus: expectedValidationStatus });
    await page.keyboard.press('Control+V');
    await page.waitForFunction(
        () => {
            const watch = /** @type {any} */ (window).__benchWatch;
            return watch?.renderAt !== null && watch?.statusAt !== null;
        },
        null,
        { timeout: 120000 }
    );
    const initialTiming = /** @type {any} */ (await page.evaluate(() => ({ .../** @type {any} */ (window).__benchWatch })));
    const renderElapsed = initialTiming.renderAt - initialTiming.start;
    const validationElapsed = initialTiming.statusAt - initialTiming.start;
    const totalElapsed = Math.max(initialTiming.renderAt, initialTiming.statusAt) - initialTiming.start;
    await page.waitForTimeout(150);
    const initialSampling = /** @type {any} */ (await page.evaluate(() => {
        const win = /** @type {any} */ (window);
        win.__bench.stop();
        return win.__bench.read();
    }));

    const typed = 'abcdef';
    await page.evaluate((value) => {
        const win = /** @type {any} */ (window);
        const watch = { start: performance.now(), typedAt: null };
        const output = document.querySelector('#output');
        const observer = new MutationObserver(() => {
            if (watch.typedAt === null && output?.textContent.includes(value)) {
                watch.typedAt = performance.now();
            }
        });
        observer.observe(/** @type {Node} */ (output), { childList: true, subtree: true, characterData: true });
        win.__benchTypingWatch = watch;
        win.__bench.start();
    }, typed);
    await page.locator('.cm-editor').click({ position: { x: 80, y: 30 } });
    await page.keyboard.press('Control+End');
    await page.keyboard.type(typed, { delay: 80 });
    await page.waitForFunction(
        () => /** @type {any} */ (window).__benchTypingWatch?.typedAt !== null,
        null,
        { timeout: 60000 }
    );
    await page.waitForTimeout(500);
    const typing = /** @type {any} */ (await page.evaluate(() => {
        const win = /** @type {any} */ (window);
        win.__bench.stop();
        const watch = win.__benchTypingWatch;
        return { wallMs: watch.typedAt - watch.start, ...win.__bench.read() };
    }));

    await context.close();
    if (pageErrors.length > 0) {
        throw new Error(`Page errors for ${variant}/${size}: ${pageErrors.join(' | ')}`);
    }
    return {
        variant,
        size,
        markdownChars: markdown.length,
        renderMs: Math.round(Math.max(0, renderElapsed)),
        validationMs: Math.round(Math.max(0, validationElapsed)),
        totalMs: Math.round(Math.max(0, totalElapsed)),
        initial: {
            maxEventLoopLagMs: Math.round(initialSampling.maxEventLoopLagMs),
            p95EventLoopLagMs: Math.round(initialSampling.p95EventLoopLagMs),
            maxLongTaskMs: Math.round(initialSampling.maxLongTaskMs),
            p95LongTaskMs: Math.round(initialSampling.p95LongTaskMs),
            totalLongTaskMs: Math.round(initialSampling.totalLongTaskMs),
            longTaskCount: initialSampling.longTaskCount,
        },
        typing: {
            wallMs: Math.round(typing.wallMs),
            maxEventLoopLagMs: Math.round(typing.maxEventLoopLagMs),
            p95EventLoopLagMs: Math.round(typing.p95EventLoopLagMs),
            maxLongTaskMs: Math.round(typing.maxLongTaskMs),
            p95LongTaskMs: Math.round(typing.p95LongTaskMs),
            totalLongTaskMs: Math.round(typing.totalLongTaskMs),
            longTaskCount: typing.longTaskCount,
        },
    };
}

function median(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function p95(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    return Math.round(sorted[index]);
}

function summarize(results) {
    const groups = [];
    for (const variant of variants) {
        for (const size of sizes) {
            const rows = results.filter((row) => row.variant === variant && row.size === size);
            if (!rows.length) continue;
            const field = (path) => rows.map((row) => path.split('.').reduce((value, key) => value[key], row));
            groups.push({
                variant,
                size,
                renderMs: median(field('renderMs')),
                validationMs: median(field('validationMs')),
                initialMaxLongTaskMs: median(field('initial.maxLongTaskMs')),
                p95InitialMaxLongTaskMs: p95(field('initial.maxLongTaskMs')),
                initialMaxEventLoopLagMs: median(field('initial.maxEventLoopLagMs')),
                p95InitialEventLoopLagMs: p95(field('initial.p95EventLoopLagMs')),
                typingWallMs: median(field('typing.wallMs')),
                typingMaxLongTaskMs: median(field('typing.maxLongTaskMs')),
                p95TypingMaxLongTaskMs: p95(field('typing.maxLongTaskMs')),
                typingMaxEventLoopLagMs: median(field('typing.maxEventLoopLagMs')),
                p95TypingEventLoopLagMs: p95(field('typing.p95EventLoopLagMs')),
                typingTotalLongTaskMs: median(field('typing.totalLongTaskMs')),
            });
        }
    }
    return groups;
}

if (build) {
    runCommand(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), 'build']);
}

const server = spawn(process.execPath, [
    resolve(root, 'node_modules/http-server/bin/http-server'),
    'dist',
    '-p', String(port),
    '-c-1',
    '-a', '127.0.0.1',
], { cwd: root, stdio: 'ignore' });
const baseUrl = `http://127.0.0.1:${port}/`;

let browser;
try {
    await waitForServer(baseUrl);
    browser = await chromium.launch();
    const results = [];
    for (const variant of variants) {
        for (const size of sizes) {
            for (let run = 0; run < runs; run += 1) {
                const result = await measureRun(browser, baseUrl, size, variant);
                results.push(result);
                console.error(`bench variant=${variant} size=${size} run=${run + 1} render=${result.renderMs}ms validation=${result.validationMs}ms typingMaxLongTask=${result.typing.maxLongTaskMs}ms`);
            }
        }
    }
    const report = {
        generatedAt: new Date().toISOString(),
        environment: {
            node: process.version,
            platform: process.platform,
            browser: browser.version(),
            hasInlineMath: withMath,
            variants,
            runs,
        },
        results,
        summary: summarize(results),
    };
    const output = JSON.stringify(report, null, 2);
    if (jsonPath) await writeFile(jsonPath, `${output}\n`);
    console.log(output);
} finally {
    if (browser) await browser.close();
    server.kill();
}
