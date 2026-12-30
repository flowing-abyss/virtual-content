import { afterEach, expect, test, vi } from 'vitest';
import { App, Component, MarkdownView, WorkspaceLeaf } from 'obsidian-test-mocks/obsidian';
import { MarkdownRenderer } from 'obsidian';
import Plugin, { VirtualContentView } from '../main.ts';
import manifest from '../manifest.json';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const header = '.virtual-footer-header-group';
const footer = '.virtual-footer-footer-group';
const rule = (renderLocation = 'header', footerText = 'tabs') => ({
	enabled: true,
	type: 'folder',
	path: '',
	contentSource: 'text',
	footerText,
	renderLocation,
});

async function setup(rules: object[] = [rule()]) {
	const app = App.createConfigured__({ files: { 'a.md': '', 'b.md': '', 'template.md': 'first' } });
	const { workspace, vault } = app;
	workspace.layoutReady = true;
	const plugin = new Plugin(app.asOriginalType__(), manifest);
	vi.spyOn(plugin, 'loadData').mockResolvedValue({ rules });
	const renderer = vi.spyOn(MarkdownRenderer, 'render').mockImplementation(async (_, text, el) => {
		el.textContent = text;
	});
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		},
	);
	plugin.load();
	await tick();
	const views: MarkdownView[] = [];
	afterEachCleanup.push(() => {
		plugin.unload();
		for (const view of views) view.unload();
	});
	function open(path = 'a.md', mode = 'preview') {
		const leaf = workspace.getLeaf('tab');
		const view = new MarkdownView(leaf);
		views.push(view);
		leaf.view = view.asOriginalType7__();
		workspace.activeLeaf = leaf;
		view.file = vault.getFileByPath(path)!;
		vi.spyOn(view, 'getState').mockReturnValue({ mode, source: false });
		const root = view.containerEl;
		document.body.append(root);
		const preview = (view.previewMode.containerEl = document.createElement('div'));
		root.replaceChildren(preview);
		preview.className = 'markdown-reading-view';
		preview.innerHTML =
			'<div class="mod-header mod-ui"></div><div class="el-h2"><h2>Topic</h2></div><div class="mod-footer"></div>';
		root.createDiv({ cls: 'markdown-source-view mod-cm6' }).innerHTML =
			'<div class="cm-editor"><div class="cm-sizer"><div class="cm-contentContainer"><div class="cm-content"></div></div></div>';
		view.load();
		return view;
	}
	const refresh = async () => {
		workspace.trigger('layout-change');
		await tick();
	};
	return { plugin, open, renderer, workspace, vault, refresh, app };
}

const afterEachCleanup: Array<() => void> = [];
afterEach(() => {
	for (const cleanup of afterEachCleanup.splice(0)) cleanup();
	vi.unstubAllGlobals();
	document.body.empty();
});

test.each(['preview', 'source'])('%s keeps interactive children through layout and host replacement', async (mode) => {
	const { open, renderer, workspace, refresh } = await setup();
	const view = open('a.md', mode);
	await refresh();
	const group = view.containerEl.querySelector<HTMLElement>(header)!;
	const input = group.createDiv();
	input.scrollTop = 42;
	for (let i = 0; i < 10; i++) workspace.trigger('layout-change');
	await tick();
	expect(renderer).toHaveBeenCalledTimes(1);
	expect(view.containerEl.querySelector(header)).toBe(group);
	expect(input.scrollTop).toBe(42);
	const parent = group.parentElement!;
	const replacement = parent.cloneNode(false) as HTMLElement;
	for (const child of [...parent.children]) if (child !== group) replacement.append(child);
	parent.replaceWith(replacement);
	await tick();
	expect(replacement.querySelector(header)).toBe(group);
	expect(renderer).toHaveBeenCalledTimes(1);
	if (mode === 'source') {
		const links = vi.spyOn(workspace, 'openLinkText').mockResolvedValue();
		const link = group.createEl('a', { cls: 'internal-link' });
		link.dataset.href = 'note';
		link.click();
		expect(links).toHaveBeenCalledTimes(1);
	}
});

test('updates just the changed group, removes disabled rules and respects source mode', async () => {
	const { plugin, open, renderer, refresh } = await setup([rule(), rule('footer', 'old')]);
	const view = open();
	await refresh();
	plugin.settings.rules[1].footerText = 'new';
	await plugin.saveSettings();
	await tick();
	expect(renderer.mock.calls.map((call) => call[1])).toEqual(['tabs', 'old', 'new']);
	expect(Component.fromOriginalType__(renderer.mock.calls[1][4])._loaded).toBe(false);
	plugin.settings.rules[1].enabled = false;
	await refresh();
	expect(view.containerEl.querySelector(footer)).toBeNull();
	expect(Component.fromOriginalType__(renderer.mock.calls[0][4])._loaded).toBe(true);
	vi.mocked(view.getState).mockReturnValue({ mode: 'source', source: true });
	await refresh();
	expect(view.containerEl.querySelector(header)).toBeNull();
	plugin.settings.renderInSourceMode = true;
	await refresh();
	expect(view.containerEl.querySelector(header)?.textContent).toBe('tabs');
});

test('file templates refresh all panes and file changes replace identical markdown', async () => {
	const { open, vault, renderer, refresh } = await setup([
		{ ...rule(), contentSource: 'file', footerFilePath: 'template.md' },
	]);
	const left = open(),
		right = open('b.md');
	await refresh();
	await vault.modify(vault.getFileByPath('template.md')!, 'second');
	await tick();
	for (const view of [left, right]) expect(view.containerEl.querySelector(header)?.textContent).toBe('second');
	expect(renderer).toHaveBeenCalledTimes(4);
	left.file = right.file;
	await refresh();
	expect(renderer).toHaveBeenCalledTimes(5);
	expect(renderer.mock.calls[4][3]).toBe('b.md');
});

test('sidebar retains the same render and isolates late completions', async () => {
	const { plugin, renderer, app } = await setup();
	let data = { content: 'x', sourcePath: 'a.md' };
	const leaf = WorkspaceLeaf.create2__(app);
	const sidebar = new VirtualContentView(leaf.asOriginalType3__(), plugin, 'id', 'name', () => data);
	sidebar.load();
	sidebar.update();
	sidebar.update();
	expect(renderer).toHaveBeenCalledTimes(1);
	data = { ...data, sourcePath: 'b.md' };
	sidebar.update();
	expect(renderer).toHaveBeenCalledTimes(2);
	expect(renderer.mock.calls[0][2]).not.toBe(renderer.mock.calls[1][2]);
	expect(Component.fromOriginalType__(renderer.mock.calls[0][4])._loaded).toBe(false);
	sidebar.unload();
	expect(Component.fromOriginalType__(renderer.mock.calls[1][4])._loaded).toBe(false);
});

test('a late renderer cannot restore disposed nodes or bind events after unload', async () => {
	const { plugin, open, renderer, refresh } = await setup();
	const view = open('a.md', 'source');
	const bind = vi.spyOn(plugin, 'attachInternalLinkHandlers');
	let finish!: () => void;
	renderer.mockImplementation(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	await refresh();
	view.unload();
	finish();
	await tick();
	expect(bind).not.toHaveBeenCalled();
	expect(view.containerEl.querySelector(header)).toBeNull();
});

test('out-of-order template lookups cannot overwrite a newer update or another active sidebar', async () => {
	const { plugin, open, vault, refresh, renderer } = await setup([
		{ ...rule(), contentSource: 'file', footerFilePath: 'template.md' },
		rule('sidebar'),
	]);
	let resolve!: (text: string) => void;
	vi.spyOn(vault, 'cachedRead').mockImplementationOnce(
		() =>
			new Promise((done) => {
				resolve = done;
			}),
	);
	open();
	await refresh();
	vault.trigger('modify', vault.getFileByPath('template.md'));
	await tick();
	open('b.md');
	await refresh();
	resolve('stale');
	await tick();
	expect(plugin.getLastSidebarContent()?.sourcePath).toBe('b.md');
	expect(renderer.mock.calls.map((call) => call[1])).toEqual(['first', 'first']);
});

test('focus and an automatic mode change move only the affected pane, with a single link handler', async () => {
	const { open, workspace, renderer, refresh } = await setup();
	const first = open(),
		second = open();
	await refresh();
	const group = first.containerEl.querySelector<HTMLElement>(header)!;
	const other = second.containerEl.querySelector(header);
	const link = group.createEl('a', { cls: 'internal-link' });
	link.dataset.href = 'note';
	const links = vi.spyOn(workspace, 'openLinkText').mockResolvedValue();
	for (const mode of ['source', 'preview', 'source', 'preview']) {
		vi.mocked(first.getState).mockReturnValue({ mode, source: false });
		await refresh();
		expect(first.containerEl.querySelector(header)).toBe(group);
		expect(!!group.closest('.markdown-reading-view')).toBe(mode === 'preview');
		link.click();
	}
	expect(links).toHaveBeenCalledTimes(2);
	expect(second.containerEl.querySelector(header)).toBe(other);
	expect(renderer).toHaveBeenCalledTimes(2);
});

test('same-anchor sections settle, fold and reappear without rendering twice', async () => {
	const section = { ...rule('section-header'), sectionHeaderText: 'Topic', sectionHeaderPlacement: 'bottom' };
	const { open, renderer, refresh, plugin } = await setup([section, { ...section, footerText: 'other' }]);
	const view = open();
	const preview = view.previewMode.containerEl;
	const heading = preview.querySelector('h2')!;
	heading.parentElement!.after(createDiv({ cls: 'el-h2' }));
	heading.parentElement!.nextElementSibling!.createEl('h2', { text: 'Next' });
	await refresh();
	const selector = '.virtual-footer-section-header-group';
	const initial = [...preview.querySelectorAll(selector)];
	expect(initial.map((group) => group.textContent)).toEqual(['tabs', 'other']);
	const observed = vi.fn();
	const observer = new MutationObserver(observed);
	observer.observe(preview, { childList: true, subtree: true });
	await refresh();
	observer.disconnect();
	expect(observed).not.toHaveBeenCalled();
	heading.setAttribute('aria-expanded', 'false');
	await tick();
	expect(preview.querySelector(selector)).toBeNull();
	heading.setAttribute('aria-expanded', 'true');
	await tick();
	expect(preview.querySelector(selector)).toBe(initial[0]);
	expect(renderer).toHaveBeenCalledTimes(2);
	plugin.settings.rules[0].footerText = 'changed';
	await refresh();
	const updated = [...preview.querySelectorAll(selector)];
	expect(updated.map((group) => group.textContent)).toEqual(['changed', 'other']);
	expect(updated[1]).toBe(initial[1]);
});

test('waits for the real destination, ignores nested targets and follows late metadata', async () => {
	const { open, renderer, refresh } = await setup([{ ...rule(), renderAboveProperties: true }]);
	const view = open();
	const preview = view.previewMode.containerEl;
	preview.replaceChildren();
	preview.createDiv({ cls: 'markdown-embed' }).createDiv({ cls: 'mod-header mod-ui' });
	await refresh();
	expect(renderer).not.toHaveBeenCalled();
	const target = preview.createDiv({ cls: 'mod-header mod-ui' });
	await tick();
	const group = target.querySelector(header)!;
	expect(group).toBeTruthy();
	const metadata = preview.createDiv({ cls: 'metadata-container' });
	await tick();
	expect(group.nextSibling).toBe(metadata);
	expect(renderer).toHaveBeenCalledTimes(1);
});

test('metadata changes honor the setting and refresh a hidden matching view', async () => {
	const { plugin, open, app, refresh, renderer } = await setup();
	const first = open(),
		second = open('b.md');
	await refresh();
	const original = first.containerEl.querySelector(header);
	first.file!.stat.mtime++;
	app.metadataCache.trigger('changed', first.file);
	await tick();
	expect(first.containerEl.querySelector(header)).toBe(original);
	plugin.settings.refreshOnMetadataChange = true;
	await plugin.saveSettings();
	await tick();
	const other = second.containerEl.querySelector(header);
	first.file!.stat.mtime++;
	await refresh();
	const count = renderer.mock.calls.length;
	app.metadataCache.trigger('changed', first.file);
	await tick();
	expect(renderer).toHaveBeenCalledTimes(count + 1);
	expect(second.containerEl.querySelector(header)).toBe(other);
});

test('layout bursts share pending reads and retain a rendering component until disposal', async () => {
	const { open, vault, refresh, renderer, plugin, workspace } = await setup([
		{ ...rule(), contentSource: 'file', footerFilePath: 'template.md' },
	]);
	let release!: (text: string) => void;
	const read = vi.spyOn(vault, 'cachedRead').mockImplementationOnce(
		() =>
			new Promise((done) => {
				release = done;
			}),
	);
	let finish!: () => void;
	renderer.mockImplementation(
		() =>
			new Promise((done) => {
				finish = done;
			}),
	);
	const bind = vi.spyOn(plugin, 'attachInternalLinkHandlers');
	open();
	for (let i = 0; i < 5; i++) await refresh();
	expect(read).toHaveBeenCalledTimes(1);
	release('first');
	await tick();
	await refresh();
	finish();
	await tick();
	expect(renderer).toHaveBeenCalledTimes(1);
	expect(bind).toHaveBeenCalledTimes(1);
	workspace.trigger('layout-change');
	plugin.unload();
	await tick();
	expect(Component.fromOriginalType__(renderer.mock.calls[0][4])._loaded).toBe(false);
	expect(document.querySelector(header)).toBeNull();
});

test('embed refreshes preserve child state and disconnect on removal', async () => {
	const { open, plugin, refresh, renderer } = await setup();
	plugin.settings.enableEmbedRendering = true;
	const view = open();
	const embed = view.previewMode.containerEl.createDiv({ cls: 'markdown-embed' });
	embed.dataset.path = 'b.md';
	embed.createDiv({ cls: 'mod-header mod-ui' });
	await refresh();
	const group = embed.querySelector<HTMLElement>(header)!;
	expect(group).toBeTruthy();
	group.createDiv({ cls: 'markdown-embed' }).dataset.path = 'b.md';
	await refresh();
	expect(embed.querySelector(header)).toBe(group);
	expect(renderer).toHaveBeenCalledTimes(2);
	const child = renderer.mock.calls.find((call) => call[3] === 'b.md')![4];
	embed.remove();
	await tick();
	expect(Component.fromOriginalType__(child)._loaded).toBe(false);
});

test('unloading during a failed render cancels its retry', async () => {
	const { open, renderer, plugin, refresh } = await setup();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	try {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		renderer.mockRejectedValueOnce(new Error('renderer unavailable'));
		open();
		await refresh();
		plugin.unload();
		await vi.advanceTimersByTimeAsync(2500);
		expect(renderer).toHaveBeenCalledTimes(1);
		expect(document.querySelector(header)).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

test('after two failed attempts, an explicit update can recover without a retry loop', async () => {
	const { open, renderer, refresh } = await setup();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	try {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		renderer.mockRejectedValueOnce(new Error('first')).mockRejectedValueOnce(new Error('second'));
		const view = open();
		await refresh();
		await vi.advanceTimersByTimeAsync(5000);
		expect(renderer).toHaveBeenCalledTimes(2);
		expect(view.containerEl.querySelector(header)).toBeNull();
		await refresh();
		expect(renderer).toHaveBeenCalledTimes(3);
		expect(view.containerEl.querySelector(header)?.textContent).toBe('tabs');
	} finally {
		vi.useRealTimers();
	}
});

test('popover renders once and disposes its component when closed', async () => {
	const { plugin, renderer } = await setup();
	const popup = document.body.createDiv({ cls: 'popover hover-popover' });
	const embed = popup.createDiv({ cls: 'markdown-embed' });
	embed.dataset.path = 'b.md';
	for (let i = 0; i < 3; i++) {
		plugin.scheduleRefresh(true);
		await tick();
	}
	expect(renderer).toHaveBeenCalledTimes(1);
	expect(renderer.mock.calls[0][3]).toBe('b.md');
	popup.remove();
	await tick();
	expect(Component.fromOriginalType__(renderer.mock.calls[0][4])._loaded).toBe(false);
});

test('canvas preview is reused, then released when editing starts', async () => {
	const { plugin, renderer, refresh } = await setup();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	try {
		plugin.settings.enableCanvasRendering = true;
		const canvas = document.body.createDiv({ cls: 'workspace-leaf mod-active' }).createDiv({ cls: 'canvas' });
		const card = canvas.createDiv({ cls: 'canvas-node' });
		card.dataset.path = 'a.md';
		card.createDiv({ cls: 'canvas-node-content markdown-embed' });
		for (let i = 0; i < 2; i++) {
			await refresh();
			await vi.advanceTimersByTimeAsync(300);
		}
		expect(renderer).toHaveBeenCalledTimes(1);
		expect(card.querySelector(header)?.textContent).toBe('tabs');
		card.classList.add('is-editing');
		await refresh();
		await vi.advanceTimersByTimeAsync(300);
		expect(card.querySelector(header)).toBeNull();
		expect(Component.fromOriginalType__(renderer.mock.calls[0][4])._loaded).toBe(false);
	} finally {
		vi.useRealTimers();
	}
});
