import { Destination, Group, RenderHost } from './render';
import {
	App,
	CachedMetadata,
	Plugin,
	PluginSettingTab,
	Setting,
	Modal,
	ButtonComponent,
	MarkdownView,
	MarkdownRenderer,
	AbstractInputSuggest,
	Component,
	TFile,
	getAllTags,
	ItemView,
	WorkspaceLeaf,
	SettingDefinitionItem,
} from 'obsidian';

// --- Enums ---

/** Defines the type of a rule, determining how it matches files (e.g., by folder, tag, or property). */
enum RuleType {
	Folder = 'folder',
	Tag = 'tag',
	Property = 'property',
	Multi = 'multi',
	Dataview = 'dataview',
}

/** Defines the source of the content for a rule (e.g., direct text input or a markdown file). */
enum ContentSource {
	Text = 'text',
	File = 'file',
}

/** Defines where the dynamic content should be rendered within the Markdown view (e.g., header or footer). */
enum RenderLocation {
	Footer = 'footer',
	Header = 'header',
	Sidebar = 'sidebar',
	SectionHeader = 'section-header',
}

type SectionHeaderPlacement = 'top' | 'bottom';

// --- Interfaces ---

/**
 * Represents a single condition for a 'Multi' rule type.
 */
interface SubCondition {
	/** The type of condition (folder, tag, or property). */
	type: 'folder' | 'tag' | 'property';
	/** Whether this condition should be negated (not met). Defaults to false. */
	negated?: boolean;
	/** For 'folder' type: path to the folder. */
	path?: string;
	/** For 'folder' type: whether to match subfolders. */
	recursive?: boolean;
	/** For 'tag' type: the tag name (without '#'). */
	tag?: string;
	/** For 'tag' type: whether to match subtags. */
	includeSubtags?: boolean;
	/** For 'property' type: the name of the frontmatter property. */
	propertyName?: string;
	/** For 'property' type: the value the frontmatter property should have. */
	propertyValue?: string;
}

/**
 * Represents a rule for injecting dynamic content into Markdown views.
 * Each rule specifies matching criteria (type: folder/tag/property), content source (text/file),
 * the content itself, and where it should be rendered (header/footer).
 */
interface Rule {
	/** A descriptive name for this rule. */
	name?: string;
	/** Whether this rule is currently active. */
	enabled?: boolean;
	/** The type of criteria for this rule (folder-based, tag-based, or property-based). */
	type: RuleType;
	/** Whether this rule's condition should be negated (not met). Defaults to false. */
	negated?: boolean;
	/** For 'folder' type: path to the folder. "" for all files, "/" for root. */
	path?: string;
	/** For 'tag' type: the tag name (without '#'). */
	tag?: string;
	/** For 'folder' type: whether to match subfolders. Defaults to true. Ignored if path is "". */
	recursive?: boolean;
	/** For 'tag' type: whether to match subtags (e.g., 'tag' matches 'tag/subtag'). Defaults to false. */
	includeSubtags?: boolean;
	/** For 'property' type: the name of the frontmatter property. */
	propertyName?: string;
	/** For 'property' type: the value the frontmatter property should have. */
	propertyValue?: string;
	/** For 'multi' type: an array of sub-conditions. */
	conditions?: SubCondition[];
	/** For 'multi' type: specifies whether ANY or ALL conditions must be met. Defaults to 'any'. */
	multiConditionLogic?: 'any' | 'all';
	/** For 'dataview' type: the Dataview query to use for matching files. */
	dataviewQuery?: string;
	/** The source from which to get the content (direct text or a file). */
	contentSource: ContentSource;
	/** Direct text content if contentSource is 'text'. */
	footerText: string; // Retained name for compatibility, though it can be header or footer content.
	/** Path to a .md file if contentSource is 'file'. */
	footerFilePath?: string; // Retained name for compatibility.
	/** Specifies whether to render in the header or footer. */
	renderLocation: RenderLocation;
	/** For 'sidebar' location: whether to show in a separate tab. */
	showInSeparateTab?: boolean;
	/** For 'sidebar' location: the name of the separate tab. */
	sidebarTabName?: string;
	/** For 'header' location: whether to render above the properties section. */
	renderAboveProperties?: boolean;
	/** For 'footer' location: whether to render above the backlinks section. */
	renderAboveBacklinks?: boolean;
	/** For 'section-header' location: the heading text to target. */
	sectionHeaderText?: string;
	/** For 'section-header' location: the heading level to target, e.g. h2. */
	sectionHeaderLevel?: string;
	/** For 'section-header' location: whether to render at the top or bottom of the section. */
	sectionHeaderPlacement?: SectionHeaderPlacement;
	/** Whether to show this rule's content in popover views. */
	showInPopover?: boolean;
	/** Whether to show this rule's content in embedded notes. */
	showInEmbed?: boolean;
	/** Whether to show this rule's content in canvas card previews. */
	showInCanvas?: boolean;
}

/**
 * Defines the settings structure for the VirtualFooter plugin.
 * Contains an array of rules that dictate content injection.
 */
interface VirtualFooterSettings {
	rules: Rule[];
	/** Whether to refresh the view on file open. Defaults to false. */
	refreshOnFileOpen?: boolean;
	/** Whether to render content in source mode. Defaults to false. */
	renderInSourceMode?: boolean;
	/** Whether to refresh the view when note metadata changes. Defaults to false. */
	refreshOnMetadataChange?: boolean;
	/** Whether to treat property values as links for matching file targets. */
	smartPropertyLinks?: boolean;
	/** Whether to enable virtual content inside embedded notes. */
	enableEmbedRendering?: boolean;
	/** Whether to enable canvas rendering support (can be expensive). */
	enableCanvasRendering?: boolean;
	/** Whether to log embed/canvas resolution details for debugging. */
	debugEmbedCanvas?: boolean;
}

type Candidate = { rule: Rule; index: number };
type Match = Candidate & {
	contentText: string;
	template?: { file: TFile; mtime: number; size: number };
};
type SidebarContent = { content: string; sourcePath: string; revision?: number };
type EmbedContext = 'embed' | 'canvas' | 'popover';

interface ViewRender {
	pending?: Promise<Match[]>;
	candidates?: Candidate[];
	matches?: Match[];
	host: RenderHost;
	file: TFile;
	mode: unknown;
	source: unknown;
	popover: boolean;
	revision?: number;
}

interface EmbedRender {
	host: RenderHost;
	context: EmbedContext;
	editing: boolean;
	revision?: number;
}

// --- Constants ---

/** Default settings for the plugin, used when no settings are found or for new rules. */
const DEFAULT_SETTINGS: VirtualFooterSettings = {
	rules: [{
		name: 'Default Rule',
		enabled: true,
		type: RuleType.Folder,
		negated: false,
		path: '', // Matches all files by default
		recursive: true,
		contentSource: ContentSource.Text,
		footerText: '', // Default content is empty
		renderLocation: RenderLocation.Footer,
		showInSeparateTab: false,
		sidebarTabName: '',
		multiConditionLogic: 'any',
		renderAboveProperties: false,
		renderAboveBacklinks: false,
		sectionHeaderText: '',
		sectionHeaderLevel: 'h2',
		sectionHeaderPlacement: 'top',
		showInPopover: true,
		showInEmbed: true,
		showInCanvas: true,
	}],
	refreshOnFileOpen: false, // Default to false
	renderInSourceMode: false, // Default to false
	refreshOnMetadataChange: false, // Default to false
	smartPropertyLinks: false, // Default to false
	enableEmbedRendering: false, // Default to false
	enableCanvasRendering: false, // Default to false
	debugEmbedCanvas: false, // Default to false
};

// CSS Classes for styling and identifying plugin-generated elements
const CSS_DYNAMIC_CONTENT_ELEMENT = 'virtual-footer-dynamic-content-element';
const CSS_HEADER_GROUP_ELEMENT = 'virtual-footer-header-group';
const CSS_FOOTER_GROUP_ELEMENT = 'virtual-footer-footer-group';
const CSS_HEADER_RENDERED_CONTENT = 'virtual-footer-header-rendered-content';
const CSS_FOOTER_RENDERED_CONTENT = 'virtual-footer-footer-rendered-content';
const CSS_SECTION_HEADER_GROUP_ELEMENT = 'virtual-footer-section-header-group';
const CSS_VIRTUAL_FOOTER_CM_PADDING = 'virtual-footer-cm-padding'; // For CodeMirror live preview footer spacing
const CSS_VIRTUAL_FOOTER_REMOVE_FLEX = 'virtual-footer-remove-flex'; // For CodeMirror live preview footer layout
const CSS_ABOVE_BACKLINKS = 'virtual-footer-above-backlinks'; // For removing min-height when above backlinks
const CSS_VIRTUAL_FOOTER_BOTTOM_PADDING_VAR = '--virtual-footer-bottom-padding';
const VIRTUAL_FOOTER_BOTTOM_PADDING_MIN = 200;
const VIRTUAL_FOOTER_BOTTOM_PADDING_MAX = 700;
const VIRTUAL_FOOTER_BOTTOM_PADDING_RATIO = 0.6;

// DOM Selectors for targeting elements in Obsidian's interface
const SELECTOR_EDITOR_CONTENT_AREA = '.cm-editor .cm-content';
const SELECTOR_EDITOR_CONTENT_CONTAINER_PARENT = '.markdown-source-view.mod-cm6 .cm-contentContainer';
const SELECTOR_LIVE_PREVIEW_CONTENT_CONTAINER = '.cm-contentContainer';
const SELECTOR_EDITOR_SIZER = '.cm-sizer'; // Target for live preview footer injection
const SELECTOR_PREVIEW_HEADER_AREA = '.mod-header.mod-ui'; // Target for reading mode header injection
const SELECTOR_PREVIEW_FOOTER_AREA = '.mod-footer'; // Target for reading mode footer injection
const SELECTOR_EMBEDDED_BACKLINKS = '.embedded-backlinks'; // Target for positioning above backlinks
const SELECTOR_METADATA_CONTAINER = '.metadata-container'; // Target for positioning above properties

const VIRTUAL_CONTENT_VIEW_TYPE = 'virtual-content-view';
const VIRTUAL_CONTENT_SEPARATE_VIEW_TYPE_PREFIX = 'virtual-content-separate-view-';
// Limit checks for follow-up writes during note creation. No polling or delayed render.
const NEW_NOTE_WINDOW_MS = 10_000;

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return value !== 0;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		if (['true', '1', 'yes', 'on', 'not'].includes(normalized)) return true;
		if (['false', '0', 'no', 'off', 'is', ''].includes(normalized)) return false;
	}
	return fallback;
}

// --- Utility Classes ---

/**
 * A suggestion provider for input fields, offering autocompletion from a given set of strings.
 */
export class MultiSuggest extends AbstractInputSuggest<string> {
	/**
	 * Creates an instance of MultiSuggest.
	 * @param inputEl The HTML input element to attach the suggester to.
	 * @param content The set of strings to use as suggestions.
	 * @param onSelectCb Callback function executed when a suggestion is selected.
	 * @param app The Obsidian App instance.
	 */
	constructor(
		private inputEl: HTMLInputElement,
		private content: Set<string>,
		private onSelectCb: (value: string) => void,
		app: App
	) {
		super(app, inputEl);
	}

	/**
	 * Filters the content set to find suggestions matching the input string.
	 * @param inputStr The current string in the input field.
	 * @returns An array of matching suggestion strings.
	 */
	getSuggestions(inputStr: string): string[] {
		const lowerCaseInputStr = inputStr.toLocaleLowerCase();
		return [...this.content].filter((contentItem) =>
			contentItem.toLocaleLowerCase().includes(lowerCaseInputStr)
		);
	}

	/**
	 * Renders a single suggestion item in the suggestion list.
	 * @param content The suggestion string to render.
	 * @param el The HTMLElement to render the suggestion into.
	 */
	renderSuggestion(content: string, el: HTMLElement): void {
		el.setText(content);
	}

	/**
	 * Handles the selection of a suggestion.
	 * @param content The selected suggestion string.
	 * @param _evt The mouse or keyboard event that triggered the selection.
	 */
	selectSuggestion(content: string, _evt: MouseEvent | KeyboardEvent): void {
		this.onSelectCb(content);
		this.inputEl.value = content; // Update input field with selected value
		this.inputEl.blur(); // Remove focus from input
		this.close(); // Close the suggestion popover
	}
}

// --- Sidebar View Class ---

export class VirtualContentView extends ItemView {
	plugin: VirtualFooterPlugin;
	viewContent: HTMLElement | null = null;
	private component: Component | undefined = undefined;
	private previous: SidebarContent | null | undefined = undefined;
	private contentProvider: () => SidebarContent | null;
	private viewId: string;
	private tabName: string;

	constructor(leaf: WorkspaceLeaf, plugin: VirtualFooterPlugin, viewId: string, tabName: string, contentProvider: () => SidebarContent | null) {
		super(leaf);
		this.plugin = plugin;
		this.viewId = viewId;
		this.tabName = tabName;
		this.contentProvider = contentProvider;
	}

	getViewType() {
		return this.viewId;
	}

	getDisplayText() {
		return this.tabName;
	}

	getIcon() {
		return 'text-select';
	}

	protected async onOpen(): Promise<void> {
		this.update();
	}

	protected async onClose(): Promise<void> {
		if (this.component) this.removeChild(this.component);
		this.component = undefined;
		this.previous = undefined;
		this.viewContent?.remove();
		this.viewContent = null;
	}

	update() {
		const data = this.contentProvider();
		if (this.component && this.previous?.content === data?.content &&
			this.previous?.sourcePath === data?.sourcePath && this.previous?.revision === data?.revision) return;
		if (this.component) this.removeChild(this.component);
		this.previous = data;
		const component = this.component = this.addChild(new Component());
		// Isolate in-flight renders: an old renderer can only write to its detached node.
		const container = this.contentEl;
		container.empty();
		const content = this.viewContent = container.createDiv({ cls: 'virtual-content-sidebar-view' });
		if (data?.content.trim()) {
			this.plugin.attachInternalLinkHandlers(content, data.sourcePath, component);
			void MarkdownRenderer.render(this.app, data.content, content, data.sourcePath, component).catch(error => {
				if (this.component !== component) return;
				this.removeChild(component);
				this.component = undefined;
				content.remove();
				console.error('VirtualContent: Failed to render sidebar', error);
			});
		} else {
			content.createEl('p', {
				text: 'No virtual content to display for the current note.',
				cls: 'virtual-content-sidebar-empty'
			});
		}
	}
}

// --- Main Plugin Class ---

/**
 * VirtualFooterPlugin dynamically injects content into the header or footer of Markdown views
 * based on configurable rules.
 */
export default class VirtualFooterPlugin extends Plugin {
	settings: VirtualFooterSettings = DEFAULT_SETTINGS;
	private viewRenders = new Map<MarkdownView, ViewRender>();
	private embedRenders = new Map<HTMLElement, EmbedRender>();
	private metadataRevisions = new WeakMap<TFile, number>();
	private newNotes = new WeakMap<TFile, number>();
	private awaitingIndex = new WeakSet<TFile>();
	private sidebarRequest = 0;
	private disposed = false;
	private refreshQueued = false;
	private refreshAll = false;
	private popoverTimer: number | undefined = undefined;

	private isCurrentRender(view: MarkdownView, render: ViewRender): boolean {
		return !this.disposed && this.viewRenders.get(view) === render &&
			view.file === render.file && view.file?.path === render.host.path &&
			render.popover === this.isInPopover(view);
	}

	private cancelViewRender(view: MarkdownView): void {
		const render = this.viewRenders.get(view);
		if (render) view.removeChild(render.host);
	}

	private initialLayoutReadyProcessed = false;
	private lastSidebarContent: SidebarContent | null = null;
	private lastSeparateTabContents: Map<string, SidebarContent> = new Map();
	private popoverObserver: MutationObserver | null = null;
	private canvasObserver: MutationObserver | null = null;
	private embedObservers: WeakMap<MarkdownView, MutationObserver> = new WeakMap();
	private embedRefreshTimeouts: WeakMap<MarkdownView, number> = new WeakMap();
	private footerPaddingObservers: WeakMap<MarkdownView, ResizeObserver> = new WeakMap();
	private editorStyles = new WeakMap<MarkdownView, { content: HTMLElement; container: HTMLElement }>();
	private canvasRefreshTimeout: number | null = null;
	private canvasRefreshInProgress = false;
	private canvasRefreshPending = false;
	private canvasInteractionHandler: ((event: Event) => void) | null = null;

	private getActiveFileForVirtualContent(): TFile | null {
		const activeView = this.app.workspace.getActiveViewOfType(MarkdownView) as { file?: unknown } | undefined;
		if (activeView?.file instanceof TFile) {
			return activeView.file;
		}

		const workspaceFile = this.app.workspace.getActiveFile();
		return workspaceFile instanceof TFile ? workspaceFile : null;
	}

	private getActiveDocument(): Document {
		return activeDocument;
	}

	private updateSidebar(filePath: string, matches: Match[], revision?: number): void {
		const combined: string[] = [];
		this.lastSeparateTabContents.clear();
		for (const { rule, contentText, index } of matches) {
			if (!contentText.trim() || rule.renderLocation !== RenderLocation.Sidebar) continue;
			if (rule.showInSeparateTab) {
				this.lastSeparateTabContents.set(this.getSeparateViewId(index), {
					content: contentText, sourcePath: filePath, revision
				});
			} else {
				combined.push(contentText);
			}
		}
		this.lastSidebarContent = { content: combined.join("\n\n"), sourcePath: filePath, revision };
		this.updateAllSidebarViews();
	}

	private async processNonMarkdownActiveFile(): Promise<void> {
		const request = ++this.sidebarRequest;
		const activeFile = this.getActiveFileForVirtualContent();
		if (!activeFile) {
			if (!this.settings.refreshOnFileOpen || this.app.workspace.getLeavesOfType('markdown').length === 0) {
				this.lastSidebarContent = null;
				this.lastSeparateTabContents.clear();
				this.updateAllSidebarViews();
			}
			return;
		}
		const path = activeFile.path;
		const matches = await this._getApplicableRulesAndContent(path);
		if (request === this.sidebarRequest && !this.disposed && this.getActiveFileForVirtualContent()?.path === path) {
			this.updateSidebar(path, matches, this.revision(activeFile));
		}
	}

	private revision(file: TFile): number | undefined {
		return this.settings.refreshOnMetadataChange ? this.metadataRevisions.get(file) : undefined;
	}

	private isNewNote(file: TFile): boolean {
		const until = this.newNotes.get(file);
		if (until === undefined) return false;
		if (performance.now() <= until) return true;
		this.newNotes.delete(file);
		return false;
	}

	private selectViewRules(file: TFile, cache: CachedMetadata | null): Candidate[] {
		// A new note can start with an indexed placeholder. Allow one more
		// index after a slow command or an input prompt, without polling.
		if (!cache || (!cache.frontmatter && !cache.tags?.length && this.isNewNote(file))) {
			this.awaitingIndex.add(file);
		}
		return this.selectRules(file, cache, true);
	}

	private checkInitialMetadata(file: TFile, cache: CachedMetadata): void {
		// The first index can describe an empty note or the unexpanded template.
		// Wait for an actual change in rule selection before doing any async work.
		let next: Candidate[] | undefined;
		for (const [view, render] of this.viewRenders) {
			const previous = render.candidates;
			if (render.file !== file || !previous || !this.isCurrentRender(view, render)) continue;
			next ??= this.selectViewRules(file, cache);
			if (next.length === previous.length && next.every(({ index }, i) => previous[i].index === index)) continue;
			// A first, empty index may only have resolved a negated condition.
			if (cache.frontmatter || cache.tags?.length) this.newNotes.delete(file);
			// Supersede stale reads, but keep the host and all unchanged groups.
			void this._processView(view, true, next);
		}
	}

	private logEmbedCanvasDebug(message: string, data?: Record<string, unknown>): void {
		if (!this.settings.debugEmbedCanvas) {
			return;
		}
		if (data) {
			console.debug(`VirtualContent: ${message}`, data);
		} else {
			console.debug(`VirtualContent: ${message}`);
		}
	}

	/**
	 * Called when the plugin is loaded.
	 */
	async onload() {
		await this.loadSettings();
		if (this.disposed) return;
		this.addSettingTab(new VirtualFooterSettingTab(this.app, this));

		this.registerView(
			VIRTUAL_CONTENT_VIEW_TYPE,
			(leaf) => new VirtualContentView(leaf, this, VIRTUAL_CONTENT_VIEW_TYPE, 'Virtual Content', () => this.getLastSidebarContent())
		);

		this.registerDynamicViews();

		this.addRibbonIcon('text-select', 'Open virtual content in sidebar', () => {
			void this.activateView(VIRTUAL_CONTENT_VIEW_TYPE);
		});

		this.addCommand({
			id: 'open-virtual-content-sidebar',
			name: 'Open in sidebar',
			callback: () => {
				void this.activateView(VIRTUAL_CONTENT_VIEW_TYPE);
			},
		});

		this.addCommand({
			id: 'open-all-virtual-content-sidebar-tabs',
			name: 'Open all sidebar tabs',
			callback: () => {
				void this.activateAllSidebarViews();
			},
		});

		const activeDocument = this.getActiveDocument();

		const refresh = () => this.scheduleRefresh();
		this.registerEvent(this.app.workspace.on('file-open', refresh));
		this.registerEvent(this.app.workspace.on('layout-change', refresh));
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => {
			if (this.settings.refreshOnFileOpen) refresh();
		}));

		this.registerEvent(this.app.metadataCache.on('changed', (file, data, cache) => {
			// A stale index of the empty file must not settle a pending non-empty write.
			if (!this.settings.refreshOnMetadataChange && data === '' && file.stat.size > 0) return;
			const awaited = this.awaitingIndex.delete(file);
			if (!this.settings.refreshOnMetadataChange) {
				if (awaited || this.isNewNote(file)) this.checkInitialMetadata(file, cache);
				return;
			}
			if (
				file === this.getActiveFileForVirtualContent() ||
				Array.from(this.viewRenders.values()).some(render => render.file === file) ||
				Array.from(this.embedRenders.values()).some(render => render.host.path === file.path)
			) {
				// A layout notification can arrive after mtime changes but before indexing finishes.
				this.metadataRevisions.set(file, (this.metadataRevisions.get(file) ?? 0) + 1);
				this.scheduleRefresh(true);
			}
		}));

		const sourceChanged = (file: { path: string }, oldPath?: string) => {
			if (this.settings.rules.some(rule => rule.enabled && rule.contentSource === ContentSource.File &&
				rule.footerFilePath && (rule.footerFilePath === file.path || rule.footerFilePath === oldPath))) {
				this.scheduleRefresh(true);
			}
		};
		this.registerEvent(this.app.vault.on('modify', sourceChanged));
		this.registerEvent(this.app.vault.on('create', file => {
			// Obsidian also emits create for existing files during vault startup.
			if (this.initialLayoutReadyProcessed && file instanceof TFile && file.extension === 'md') {
				this.newNotes.set(file, performance.now() + NEW_NOTE_WINDOW_MS);
			}
			sourceChanged(file);
		}));
		this.registerEvent(this.app.vault.on('delete', sourceChanged));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			sourceChanged(file, oldPath);
			if (Array.from(this.viewRenders.values()).some(render => render.file === file)) refresh();
		}));

		this.registerDomEvent(activeDocument, 'mouseover', event => {
			if ((event.target as Element).matches?.('a.internal-link, .internal-link a, [data-href]')) {
				this.queuePopovers(100);
			}
		});
		this.registerDomEvent(activeDocument, 'click', event => {
			if ((event.target as Element).closest?.('.popover.hover-popover')) this.queuePopovers(150);
		});

		// Popovers and canvas cards have no MarkdownView to own their components.
		this.popoverObserver = new MutationObserver(records => {
			if (this.embedRenders.size && records.some(record => record.removedNodes.length)) {
				this.pruneEmbeds();
			}
			if (records.some(record => Array.from(record.addedNodes).some(node =>
				node.instanceOf(HTMLElement) && (node.matches('.popover.hover-popover') ||
					node.querySelector('.popover.hover-popover'))))) this.queuePopovers(50);
		});
		this.popoverObserver.observe(activeDocument.body, { childList: true, subtree: true });

		if (this.settings.enableCanvasRendering) {
			// Observe the document for canvas node updates
			this.canvasObserver = new MutationObserver((mutations) => {
				for (const mutation of mutations) {
					if (mutation.type === 'childList') {
						const addedOrRemovedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
						const hasCanvasNodeChange = addedOrRemovedNodes.some((node) => {
							return node.instanceOf(HTMLElement) && (node.classList.contains('canvas-node') || node.querySelector('.canvas-node'));
						});
						if (hasCanvasNodeChange) {
							this.queueCanvasEmbedRefresh();
						}
					}
					if (mutation.type === 'attributes' && mutation.target.instanceOf(HTMLElement)) {
						const target = mutation.target;
						if (target.classList.contains('canvas-node')) {
							this.queueCanvasEmbedRefresh();
						}
					}
				}
			});

			if (this.canvasObserver) {
				this.canvasObserver.observe(activeDocument.body, {
					childList: true,
					subtree: true,
					attributes: true,
					attributeFilter: ['class', 'data-path', 'data-href', 'data-src', 'src']
				});
			}

			this.canvasInteractionHandler = (event: Event) => {
				const target = event.target as HTMLElement | null;
				if (target?.closest?.('.canvas')) {
					this.queueCanvasEmbedRefresh();
				}
			};
			this.registerDomEvent(activeDocument, 'wheel', this.canvasInteractionHandler, true);
			this.registerDomEvent(activeDocument, 'pointerup', this.canvasInteractionHandler, true);
		}

		this.app.workspace.onLayoutReady(() => {
			if (this.disposed) return;
			this.initialLayoutReadyProcessed = true;
			this.scheduleRefresh(true);
		});
	}

	onunload() {
		this.disposed = true;
		this.popoverObserver?.disconnect();
		this.canvasObserver?.disconnect();
		window.clearTimeout(this.popoverTimer);
		if (this.canvasRefreshTimeout !== null) window.clearTimeout(this.canvasRefreshTimeout);
		for (const view of this.viewRenders.keys()) this.cancelViewRender(view);
		for (const container of this.embedRenders.keys()) this.removeEmbed(container);
	}

	// Obsidian often emits file-open, focus and layout-change in the same turn.
	public scheduleRefresh(all = false): void {
		if (!this.initialLayoutReadyProcessed || this.disposed) return;
		this.refreshAll ||= all;
		if (this.refreshQueued) return;
		this.refreshQueued = true;
		queueMicrotask(() => {
			this.refreshQueued = false;
			if (this.disposed) return;
			const refreshAll = this.refreshAll;
			this.refreshAll = false;
			const workspace = this.app.workspace;
			const active = workspace.getActiveViewOfType(MarkdownView);
			const views = new Set(workspace.getLeavesOfType('markdown').map(leaf => leaf.view));
			if (active) views.add(active);
			for (const [view, render] of this.viewRenders) {
				if (!views.has(view) || !this.isCurrentRender(view, render)) this.cancelViewRender(view);
			}
			for (const view of views) {
				if (!(view instanceof MarkdownView) || !view.file) continue;
				const render = this.viewRenders.get(view);
				const state = view.getState();
				if (refreshAll || active === view || !render || state.mode !== render.mode || state.source !== render.source) {
					void this._processView(view, refreshAll);
				}
			}
			if (!active?.file) void this.processNonMarkdownActiveFile();
			this.pruneEmbeds();
			if (refreshAll) this.processPopoverViews();
			this.queueCanvasEmbedRefresh();
		});
	}

	private isInPopover(view: MarkdownView): boolean {
		return !!view.containerEl.closest('.popover.hover-popover');
	}

	private queuePopovers(delay: number): void {
		window.clearTimeout(this.popoverTimer);
		this.popoverTimer = window.setTimeout(() => this.processPopoverViews(), delay);
	}

	private processPopoverViews(): void {
		for (const popover of this.getActiveDocument().querySelectorAll('.popover.hover-popover')) {
			const embed = popover.querySelector<HTMLElement>('.markdown-embed');
			if (!embed) continue;
			const title = popover.querySelector('.inline-title')?.textContent?.trim();
			const path = this.extractPathFromElement(embed) ||
				(title && this.resolveFirstPathCandidate([title, title + '.md']));
			if (path) void this.processEmbedContainer(embed, path, rule => rule.showInPopover !== false, 'popover');
			else this.removeEmbed(embed);
		}
	}

	private queueEmbedRefresh(view: MarkdownView): void {
		if (!this.settings.enableEmbedRendering) {
			return;
		}
		if (this.embedRefreshTimeouts.has(view)) return;
		const timeout = window.setTimeout(() => {
			this.embedRefreshTimeouts.delete(view);
			void this.processEmbedsInView(view);
		}, 250);
		this.embedRefreshTimeouts.set(view, timeout);
	}

	private queueCanvasEmbedRefresh(): void {
		if (this.disposed || !this.settings.enableCanvasRendering) {
			return;
		}
		if (!this.isCanvasActive()) {
			return;
		}
		if (this.canvasRefreshInProgress) {
			this.canvasRefreshPending = true;
			return;
		}
		if (this.canvasRefreshTimeout !== null) return;
		this.canvasRefreshTimeout = window.setTimeout(() => {
			this.canvasRefreshTimeout = null;
			this.canvasRefreshInProgress = true;
			void this.processCanvasEmbeds().catch(error => {
				console.error('VirtualContent: Failed to update canvas', error);
			}).finally(() => {
				this.canvasRefreshInProgress = false;
				if (this.canvasRefreshPending) {
					this.canvasRefreshPending = false;
					this.queueCanvasEmbedRefresh();
				}
			});
		}, 250);
	}

	private ensureEmbedObserver(view: MarkdownView): void {
		if (!this.settings.enableEmbedRendering) {
			return;
		}
		if (this.embedObservers.has(view)) {
			return;
		}
		const observer = new MutationObserver(records => {
			if (this.embedRenders.size && records.some(record => record.removedNodes.length)) this.pruneEmbeds();
			const changed = records.some(({target, addedNodes, type}) => {
				if (!target.instanceOf(HTMLElement) || target.closest('.' + CSS_DYNAMIC_CONTENT_ELEMENT)) return false;
				if (type === 'attributes') return target.matches('.markdown-embed');
				return Array.from(addedNodes).some(node => node.instanceOf(HTMLElement) &&
					!node.classList.contains(CSS_DYNAMIC_CONTENT_ELEMENT) &&
					(node.matches('.markdown-embed') || node.querySelector('.markdown-embed')));
			});
			if (changed) this.queueEmbedRefresh(view);
		});
		observer.observe(view.containerEl, { childList: true, subtree: true, attributeFilter: ['data-path', 'data-src', 'src', 'data-href'] });
		this.embedObservers.set(view, observer);
	}

	private isEmbedInCanvas(embed: HTMLElement): boolean {
		return !!embed.closest('.canvas, .canvas-node, .canvas-node-container, .canvas-node-content');
	}

	private extractEmbedFilePath(embed: HTMLElement): string | null {
		const canvasNode = embed.closest('.canvas-node');
		if (canvasNode) {
			const canvasPath = this.extractCanvasNodePath(canvasNode as HTMLElement);
			if (canvasPath) {
				this.logEmbedCanvasDebug('Canvas node path resolved', {
					canvasPath
				});
				return canvasPath;
			}
		}

		const embedContainer = embed.closest<HTMLElement>('.markdown-embed');
		const scopedContainer = embedContainer || embed;
		const embedLink = scopedContainer.querySelector<HTMLAnchorElement>('.markdown-embed-link a.internal-link[data-href]');
		const embedLinkHref = embedLink?.dataset?.href;
		const rawCandidates = [
			scopedContainer.getAttribute('data-path'),
			scopedContainer.getAttribute('data-src'),
			scopedContainer.getAttribute('src'),
			scopedContainer.getAttribute('data-href'),
			scopedContainer.dataset?.path,
			scopedContainer.dataset?.src,
			scopedContainer.dataset?.href,
			embedLinkHref,
		];
		const resolved = this.resolveFirstPathCandidate(rawCandidates);
		if (!resolved) {
			this.logEmbedCanvasDebug('Embed candidates not resolved', {
				embedClass: scopedContainer.className,
				candidates: rawCandidates.filter(Boolean)
			});
		}
		return resolved;
	}

	private extractCanvasNodePath(canvasNode: HTMLElement): string | null {
		const rawCandidates = [
			canvasNode.getAttribute('data-path'),
			canvasNode.getAttribute('data-href'),
			canvasNode.getAttribute('data-src'),
			canvasNode.getAttribute('data-file'),
			canvasNode.getAttribute('data-file-path'),
			canvasNode.getAttribute('data-filepath'),
			canvasNode.dataset?.path,
			canvasNode.dataset?.href,
			canvasNode.dataset?.src,
			canvasNode.dataset?.file,
			canvasNode.dataset?.filePath,
			canvasNode.dataset?.filepath,
		];

		const linkCandidate = canvasNode.querySelector<HTMLAnchorElement>('.canvas-node-title a.internal-link[data-href]');
		if (linkCandidate?.dataset?.href) {
			rawCandidates.push(linkCandidate.dataset.href);
		}

		const titleEl = canvasNode.querySelector<HTMLElement>('.canvas-node-title, .canvas-node-header, .canvas-node-label');
		const titleText = titleEl?.textContent?.trim();
		if (titleText) {
			rawCandidates.push(titleText);
		}

		const resolved = this.resolveFirstPathCandidate(rawCandidates);
		if (!resolved) {
			const attrDump: Record<string, string> = {};
			Array.from(canvasNode.attributes).forEach(attr => {
				attrDump[attr.name] = attr.value;
			});
			this.logEmbedCanvasDebug('Canvas node path not resolved', {
				canvasNodeClass: canvasNode.className,
				attributes: attrDump,
				candidates: rawCandidates.filter(Boolean)
			});
		}
		return resolved;
	}

	private extractPathFromElement(element: HTMLElement): string | null {
		const rawCandidates = [
			element.getAttribute('data-path'),
			element.getAttribute('data-href'),
			element.getAttribute('data-src'),
			element.getAttribute('src'),
			element.dataset?.path,
			element.dataset?.href,
			element.dataset?.src,
		];

		return this.resolveFirstPathCandidate(rawCandidates);
	}

	private resolveFirstPathCandidate(rawCandidates: Array<string | null | undefined>): string | null {
		for (const raw of rawCandidates) {
			if (!raw) continue;
			const cleaned = raw.split('#')[0].split('^')[0].trim();
			if (!cleaned) continue;
			const resolved = this.app.metadataCache.getFirstLinkpathDest(cleaned, '');
			if (resolved) {
				return resolved.path;
			}
			const abstractFile = this.app.vault.getAbstractFileByPath(cleaned);
			if (abstractFile instanceof TFile) {
				return abstractFile.path;
			}
		}

		return null;
	}

	private removeEmbed(container: HTMLElement): void {
		const render = this.embedRenders.get(container);
		this.embedRenders.delete(container);
		render?.host.unload();
	}

	private pruneEmbeds(): void {
		for (const [container, { context }] of this.embedRenders) {
			if (!container.isConnected || (context === 'embed' && !this.settings.enableEmbedRendering) ||
				(context === 'canvas' && !this.settings.enableCanvasRendering)) this.removeEmbed(container);
		}
	}

	private async processEmbedContainer(
		container: HTMLElement, filePath: string, allowRule: (rule: Rule) => boolean, context: EmbedContext
	): Promise<void> {
		if (this.disposed || !container.isConnected) return;
		const editing = !!container.closest('.popover.hover-popover.is-editing') || !!this.findOwned(container, SELECTOR_EDITOR_SIZER);
		const file = this.app.vault.getAbstractFileByPath(filePath);
		const revision = file instanceof TFile ? this.revision(file) : undefined;
		let render = this.embedRenders.get(container);
		if (!render || render.host.path !== filePath || render.context !== context ||
			render.editing !== editing || render.revision !== revision) {
			this.removeEmbed(container);
			const host: RenderHost = new RenderHost(this.app, container, filePath,
				() => !this.disposed && container.isConnected && this.embedRenders.get(container)?.host === host,
				this.attachInternalLinkHandlers.bind(this));
			this.embedRenders.set(container, render = { host, context, editing, revision });
			host.load();
		}
		const { host } = render;
		const request = ++host.request;
		const matches = await this._getApplicableRulesAndContent(filePath);
		if (this.disposed || request !== host.request || this.embedRenders.get(container) !== render || !container.isConnected) return;
		await host.update(this.buildGroups(matches.filter(({ rule }) => allowRule(rule)), filePath,
			() => container, editing, context));
	}

	private async processEmbedsInView(view: MarkdownView): Promise<void> {
		if (this.disposed || !this.settings.enableEmbedRendering) return;
		const render = this.viewRenders.get(view);
		const embeds = Array.from(view.containerEl.querySelectorAll<HTMLElement>('.markdown-embed'));
		this.logEmbedCanvasDebug('Embed scan in view', {
			viewPath: view.file?.path,
			embedCount: embeds.length
		});
		for (const embed of embeds) {
			if (!this.settings.enableEmbedRendering || !render || !this.isCurrentRender(view, render)) return;
			if (!view.containerEl.contains(embed)) continue;
			if (embed.closest('.popover.hover-popover, .' + CSS_DYNAMIC_CONTENT_ELEMENT)) {
				continue;
			}
			if (this.isEmbedInCanvas(embed)) {
				continue;
			}
			const filePath = this.extractEmbedFilePath(embed);
			if (!filePath) {
				this.removeEmbed(embed);
				this.logEmbedCanvasDebug('Embed path not resolved', {
					embedClass: embed.className
				});
				continue;
			}
			await this.processEmbedContainer(embed, filePath, (rule) => rule.showInEmbed !== false, 'embed');
		}
	}

	private getCanvasNodes(): HTMLElement[] {
		const activeDocument = this.getActiveDocument();
		const canvasRoot = activeDocument.querySelector('.canvas');
		const scopedNodes = canvasRoot ? Array.from(canvasRoot.querySelectorAll<HTMLElement>('.canvas-node')) : [];
		if (scopedNodes.length > 0) {
			return scopedNodes;
		}
		return Array.from(activeDocument.querySelectorAll<HTMLElement>('.canvas-node'));
	}

	private isCanvasActive(): boolean {
		return !!this.getActiveDocument().querySelector('.workspace-leaf.mod-active .canvas, .workspace-leaf.mod-active .canvas-wrapper');
	}

	private async processCanvasEmbeds(): Promise<void> {
		if (this.disposed || !this.settings.enableCanvasRendering) {
			return;
		}
		if (!this.isCanvasActive()) {
			return;
		}
		const activeDocument = this.getActiveDocument();
		const canvasRoot = activeDocument.querySelector('.canvas');
		if (!canvasRoot) {
			return;
		}
		const canvasNodes = this.getCanvasNodes();
		this.logEmbedCanvasDebug('Canvas embed scan', {
			nodeCount: canvasNodes.length
		});
		if (canvasNodes.length === 0) {
			return;
		}
		for (const node of canvasNodes) {
			if (this.disposed || !this.settings.enableCanvasRendering) return;
			const embedContainer = node.querySelector<HTMLElement>('.canvas-node-content.markdown-embed, .canvas-node-content .markdown-embed');
			if (!embedContainer) {
				continue;
			}
			if (node.classList.contains('is-editing') || this.findOwned(embedContainer, '.cm-editor')) {
				this.removeEmbed(embedContainer);
				continue;
			}
			const filePath = this.extractCanvasNodePath(node);
			if (!filePath) {
				this.removeEmbed(embedContainer);
				this.logEmbedCanvasDebug('Canvas embed path not resolved', {
					embedClass: embedContainer.className
				});
				continue;
			}
			this.logEmbedCanvasDebug('Canvas embed resolved', {
				filePath
			});
			await this.processEmbedContainer(embedContainer, filePath, (rule) => rule.showInCanvas !== false, 'canvas');
		}
	}

	private createViewRender(view: MarkdownView, file: TFile): ViewRender {
		const { mode, source } = view.getState();
		const host = new RenderHost(this.app, view.containerEl, file.path,
			() => this.isCurrentRender(view, render), this.attachInternalLinkHandlers.bind(this));
		const render: ViewRender = { host, file, mode, source, popover: this.isInPopover(view), revision: this.revision(file) };
		this.viewRenders.set(view, render);
		host.register(() => {
			if (this.viewRenders.get(view) !== render) return;
			this.viewRenders.delete(view);
			this.removeLivePreviewFooterStyles(view);
			this.removeFooterBottomPadding(view);
			this.stopEmbedObserver(view);
			for (const container of this.embedRenders.keys()) {
				if (view.containerEl.contains(container)) this.removeEmbed(container);
			}
		});
		view.addChild(host);
		return render;
	}

	private async _processView(view: MarkdownView, refreshAll = false, candidates?: Candidate[]): Promise<void> {
		if (this.disposed || !view.file) return;
		let render = this.viewRenders.get(view);
		if (!render || !this.isCurrentRender(view, render) || render.revision !== this.revision(view.file)) {
			this.cancelViewRender(view);
			render = this.createViewRender(view, view.file);
		}
		const { host, popover, revision } = render;
		const { mode, source } = view.getState();
		render.mode = mode;
		render.source = source;
		const request = ++host.request;
		const active = this.app.workspace.getActiveViewOfType(MarkdownView) === view;
		const sidebarRequest = active ? ++this.sidebarRequest : undefined;
		// Layout events must not starve a slow lookup. Explicit invalidations
		// (settings, metadata or template events) always start a new one.
		if (refreshAll || !render.pending) {
			candidates ??= this.selectViewRules(render.file, this.app.metadataCache.getFileCache(render.file));
			render.candidates = candidates;
			if (refreshAll || !render.matches || !this.canReuseMatches(render.matches, candidates)) {
				render.matches = undefined;
				render.pending = this._getApplicableRulesAndContent(host.path, candidates);
			}
		}
		const pending = render.pending;
		if (pending) {
			const matches = await pending.finally(() => {
				if (render.pending === pending) render.pending = undefined;
			});
			if (request !== host.request || !this.isCurrentRender(view, render)) return;
			const state = view.getState();
			if (state.mode !== mode || state.source !== source) return;
			render.matches = matches;
		}
		const matches = render.matches;
		if (!matches) return;
		const visible = popover ? matches.filter(({ rule }) => rule.showInPopover !== false) : matches;
		if (sidebarRequest === this.sidebarRequest && (!pending || this.app.workspace.getActiveViewOfType(MarkdownView) === view)) {
			this.updateSidebar(host.path, visible, revision);
		}

		const editing = mode === 'source';
		const enabled = mode === 'preview' || (editing && (!source || this.settings.renderInSourceMode));
		const root = () => editing
			? this.findOwned(view.containerEl, '.markdown-source-view.mod-cm6')
			: view.previewMode?.containerEl;
		const groups = enabled ? this.buildGroups(visible, host.path, () => {
			const container = root();
			return container && view.containerEl.contains(container) ? container : null;
		}, editing) : [];
		const hasFooter = groups.some(group => group.key.startsWith('footer'));
		if (hasFooter) this.applyFooterBottomPadding(view);
		else this.removeFooterBottomPadding(view);
		if (editing && hasFooter) {
			this.applyLivePreviewFooterStyles(view);
			for (const group of groups) {
				if (group.key.startsWith('footer')) group.onMove = () => this.applyLivePreviewFooterStyles(view);
			}
		} else this.removeLivePreviewFooterStyles(view);

		if (this.settings.enableEmbedRendering) this.ensureEmbedObserver(view);
		else this.stopEmbedObserver(view);
		await Promise.all([host.update(groups), this.processEmbedsInView(view)]);
	}

	// A nested note or a widget can contain a complete second set of Obsidian targets.
	private findOwned(root: HTMLElement, selector: string): HTMLElement | null {
		for (const element of root.querySelectorAll<HTMLElement>(selector)) {
			const owner = element.closest('.markdown-embed, .internal-embed, .' + CSS_DYNAMIC_CONTENT_ELEMENT);
			if (!owner || owner === root || !root.contains(owner)) return element;
		}
		return null;
	}

	private buildGroups(
		matches: Match[], path: string, root: () => HTMLElement | null, editing: boolean, context?: EmbedContext
	): Group[] {
		const groups: Group[] = [];
		for (const location of [RenderLocation.Header, RenderLocation.Footer]) {
			const header = location === RenderLocation.Header;
			for (const special of [false, true]) {
				const text = matches.filter(({rule, contentText}) => rule.renderLocation === location &&
					!!contentText.trim() && (header ? !!rule.renderAboveProperties : !context && !!rule.renderAboveBacklinks) === special)
					.map(match => match.contentText).join('\n\n');
				if (!text) continue;
				groups.push({
					key: location + (special ? '-above' : ''), text, watchAnchor: special || !!context,
					create: doc => {
						const el = doc.createElement('div');
						el.classList.add(CSS_DYNAMIC_CONTENT_ELEMENT, header ? CSS_HEADER_GROUP_ELEMENT : CSS_FOOTER_GROUP_ELEMENT,
							header ? CSS_HEADER_RENDERED_CONTENT : CSS_FOOTER_RENDERED_CONTENT);
						if (special) el.classList.add(header ? 'virtual-footer-above-properties' : CSS_ABOVE_BACKLINKS);
						if (context) el.dataset.sourcePath = path;
						if (context === 'embed') el.classList.add('virtual-footer-embedded-content');
						if (context === 'canvas') el.classList.add('virtual-footer-canvas-content');
						return el;
					},
					destination: () => this.groupDestination(root(), editing, header, special, context),
				});
			}
		}
		if (editing && !context) return groups; // Main editor sections are not supported by Obsidian.
		for (const { rule, contentText, index } of matches) {
			if (rule.renderLocation !== RenderLocation.SectionHeader || !contentText.trim() || !rule.sectionHeaderText?.trim()) continue;
			const section = { ...rule };
			groups.push({
				key: JSON.stringify(['section', index, section.sectionHeaderText, section.sectionHeaderLevel, section.sectionHeaderPlacement]),
				text: contentText, section: true,
				create: doc => {
					const el = doc.createElement('div');
					el.classList.add(CSS_DYNAMIC_CONTENT_ELEMENT, CSS_SECTION_HEADER_GROUP_ELEMENT);
					this.setSectionHeaderDataset(el, section, index);
					el.dataset.sourcePath = path;
					return el;
				},
				destination: () => this.sectionDestination(root(), editing, section, context),
			});
		}
		return groups;
	}

	private groupDestination(
		root: HTMLElement | null, editing: boolean, header: boolean, special: boolean, context?: EmbedContext
	): Destination | null {
		if (!root) return null;
		if (special) {
			const anchor = this.findOwned(root, header ? SELECTOR_METADATA_CONTAINER : SELECTOR_EMBEDDED_BACKLINKS);
			if (anchor?.parentElement && !anchor.closest('.cm-content')) return { parent: anchor.parentElement, before: anchor };
		}
		const target = this.findOwned(root, editing
			? (header ? SELECTOR_LIVE_PREVIEW_CONTENT_CONTAINER : SELECTOR_EDITOR_SIZER)
			: (header ? SELECTOR_PREVIEW_HEADER_AREA : SELECTOR_PREVIEW_FOOTER_AREA));
		if (target) {
			if (editing && header && target.parentElement) return { parent: target.parentElement, before: target };
			return { parent: target };
		}
		if (!context) return null;
		const fallback = this.findOwned(root, header ? '.markdown-preview-view, .markdown-embed-content' : '.markdown-preview-sizer.markdown-preview-section');
		if (!header && fallback?.parentElement) return { parent: fallback.parentElement, before: fallback.nextSibling };
		return { parent: fallback ?? root, before: !fallback && header ? root.firstChild : null };
	}

	private sectionDestination(
		root: HTMLElement | null, editing: boolean, rule: Rule, context?: EmbedContext
	): Destination | null {
		if (!root) return null;
		const heading = editing ? this.findEditorSectionTarget(root, rule) : this.findPreviewSectionTarget(root, rule);
		if (!heading || this.isHeadingCollapsed(heading)) return null;
		const anchor = editing ? heading : heading.parentElement || heading;
		if (rule.sectionHeaderPlacement === 'bottom') {
			const level = this.getSectionHeaderLevelNumber(rule);
			const end = editing ? this.getEditorSectionEnd(heading, level) : this.getPreviewSectionEnd(heading, level);
			const previous = end?.previousSibling;
			if (!context && previous?.instanceOf(HTMLElement) && previous !== anchor &&
				!previous.classList.contains(CSS_DYNAMIC_CONTENT_ELEMENT)) return { parent: previous };
			const parent = end?.parentElement ?? anchor.parentElement;
			return parent && root.contains(parent) ? { parent, before: end } : null;
		}
		if (!context && anchor !== heading) return { parent: anchor };
		const parent = anchor.parentElement;
		return parent && root.contains(parent) ? { parent, before: anchor.nextSibling } : null;
	}

	private normalizeSectionHeaderText(text: string): string {
		return text.replace(/\s+/g, ' ').trim().toLowerCase();
	}

	private getSectionHeaderLevelNumber(rule: Rule): number {
		const match = (rule.sectionHeaderLevel || 'h2').match(/^h([1-6])$/);
		return match ? Number(match[1]) : 2;
	}

	private findPreviewSectionTarget(container: HTMLElement, rule: Rule): HTMLElement | null {
		const targetText = this.normalizeSectionHeaderText(rule.sectionHeaderText || '');
		if (!targetText) return null;

		const selector = rule.sectionHeaderLevel || 'h2';
		const headings = Array.from(container.querySelectorAll<HTMLElement>(selector));
		return headings.find((heading) => {
			for (let parent: HTMLElement | null = heading; parent && parent !== container; parent = parent.parentElement) {
				if (parent.matches('.internal-embed, .markdown-embed, .' + CSS_DYNAMIC_CONTENT_ELEMENT)) return false;
			}
			return this.normalizeSectionHeaderText(heading.textContent || '') === targetText;
		}) || null;
	}

	private findEditorSectionTarget(container: HTMLElement, rule: Rule): HTMLElement | null {
		const targetText = this.normalizeSectionHeaderText(rule.sectionHeaderText || '');
		if (!targetText) return null;

		const level = this.getSectionHeaderLevelNumber(rule);
		const headings = Array.from(container.querySelectorAll<HTMLElement>(`.cm-line.HyperMD-header-${level}`));
		return headings.find((heading) => {
			const text = (heading.textContent || '').replace(/^#+\s*/, '');
			return this.normalizeSectionHeaderText(text) === targetText;
		}) || null;
	}

	private getPreviewSectionEnd(heading: HTMLElement, level: number): Node | null {
		let node: Node | null = heading.parentElement?.nextSibling || heading.nextSibling;
		while (node) {
			if (node.instanceOf(HTMLElement) && !node.classList.contains(CSS_DYNAMIC_CONTENT_ELEMENT)) {
				const nextHeading = node.matches('h1,h2,h3,h4,h5,h6')
					? node
					: this.findOwned(node, 'h1,h2,h3,h4,h5,h6');
				if (nextHeading) {
					const nextLevel = Number(nextHeading.tagName.substring(1));
					if (nextLevel <= level) {
						return node;
					}
				}
			}
			node = node.nextSibling;
		}
		return null;
	}

	private getEditorSectionEnd(headingLine: HTMLElement, level: number): Node | null {
		let node: Node | null = headingLine.nextSibling;
		while (node) {
			if (node.instanceOf(HTMLElement)) {
				for (let currentLevel = 1; currentLevel <= level; currentLevel++) {
					if (node.classList.contains(`HyperMD-header-${currentLevel}`)) {
						return node;
					}
				}
			}
			node = node.nextSibling;
		}
		return null;
	}

	private isHeadingCollapsed(heading: HTMLElement): boolean {
		let element: HTMLElement | null = heading;
		let depth = 0;
		while (element && depth < 4) {
			const className = element.className.toString().toLowerCase();
			if (
				element.getAttribute('aria-expanded') === 'false' ||
				className.includes('is-collapsed') ||
				className.includes('is-folded') ||
				className.includes('folded')
			) {
				return true;
			}
			element = element.parentElement;
			depth++;
		}
		return false;
	}

	private setSectionHeaderDataset(groupDiv: HTMLElement, rule: Rule, ruleIndex: number): void {
		groupDiv.dataset.ruleIndex = String(ruleIndex);
		groupDiv.dataset.sectionHeaderText = rule.sectionHeaderText || '';
		groupDiv.dataset.sectionHeaderLevel = rule.sectionHeaderLevel || 'h2';
		groupDiv.dataset.sectionHeaderPlacement = rule.sectionHeaderPlacement || 'top';
	}

	private computeFooterBottomPaddingPx(containerHeight: number): number {
		const rawPadding = Math.round(containerHeight * VIRTUAL_FOOTER_BOTTOM_PADDING_RATIO);
		return Math.max(VIRTUAL_FOOTER_BOTTOM_PADDING_MIN, Math.min(VIRTUAL_FOOTER_BOTTOM_PADDING_MAX, rawPadding));
	}

	private applyFooterBottomPadding(view: MarkdownView): void {
		if (this.footerPaddingObservers.has(view)) return;
		const updatePadding = () => {
			const containerHeight = view.containerEl.clientHeight;
			if (!containerHeight) {
				return;
			}
			const paddingPx = this.computeFooterBottomPaddingPx(containerHeight);
			view.containerEl.style.setProperty(CSS_VIRTUAL_FOOTER_BOTTOM_PADDING_VAR, `${paddingPx}px`);
		};

		updatePadding();
		const observer = new ResizeObserver(updatePadding);
		observer.observe(view.containerEl);
		this.footerPaddingObservers.set(view, observer);
	}

	private removeFooterBottomPadding(view: MarkdownView): void {
		const observer = this.footerPaddingObservers.get(view);
		if (observer) {
			observer.disconnect();
			this.footerPaddingObservers.delete(view);
		}
		view.containerEl.style.removeProperty(CSS_VIRTUAL_FOOTER_BOTTOM_PADDING_VAR);
	}

	/**
	 * Applies CSS classes to adjust CodeMirror (Live Preview) layout for footer content.
	 * @param view The MarkdownView in Live Preview mode.
	 */
	private applyLivePreviewFooterStyles(view: MarkdownView): void {
		const content = this.findOwned(view.containerEl, SELECTOR_EDITOR_CONTENT_AREA);
		const container = this.findOwned(view.containerEl, SELECTOR_EDITOR_CONTENT_CONTAINER_PARENT);
		const previous = this.editorStyles.get(view);
		if (previous && previous.content === content && previous.container === container) return;
		this.removeLivePreviewFooterStyles(view);
		if (!content || !container) return;
		content.classList.add(CSS_VIRTUAL_FOOTER_CM_PADDING);
		container.classList.add(CSS_VIRTUAL_FOOTER_REMOVE_FLEX);
		this.editorStyles.set(view, { content, container });
	}

	private removeLivePreviewFooterStyles(view: MarkdownView): void {
		const previous = this.editorStyles.get(view);
		if (!previous) return;
		previous.content.classList.remove(CSS_VIRTUAL_FOOTER_CM_PADDING);
		previous.container.classList.remove(CSS_VIRTUAL_FOOTER_REMOVE_FLEX);
		this.editorStyles.delete(view);
	}

	private stopEmbedObserver(view: MarkdownView): void {
		this.embedObservers.get(view)?.disconnect();
		this.embedObservers.delete(view);
		window.clearTimeout(this.embedRefreshTimeouts.get(view));
		this.embedRefreshTimeouts.delete(view);
	}

	// Select local rules synchronously, before any file reads or Dataview queries.
	private selectRules(file: TFile, cache: CachedMetadata | null, waitForIndex = false): Candidate[] {
		const candidates: Candidate[] = [];
		let tags: string[] | undefined;
		const matches = (condition: Rule | SubCondition): boolean => {
			let result: boolean;
			if (condition.type === 'folder') {
				result = this._checkFolderMatch(file, condition);
			} else {
				// Unknown metadata cannot satisfy a negated condition either.
				if (!cache && waitForIndex) return false;
				if (condition.type === 'tag') {
					tags ??= cache ? (getAllTags(cache) ?? []).map(tag => tag.substring(1)) : [];
					result = this._checkTagMatch(tags, condition);
				} else {
					result = this._checkPropertyMatch(cache?.frontmatter, condition);
				}
			}
			return condition.negated ? !result : result;
		};

		for (const [index, rule] of this.settings.rules.entries()) {
			if (!rule.enabled) continue;
			if (rule.type === RuleType.Multi) {
				const conditions = rule.conditions;
				if (!conditions?.length) continue;
				if (rule.multiConditionLogic === 'all' ? !conditions.every(matches) : !conditions.some(matches)) continue;
			} else if (rule.type !== RuleType.Dataview && !matches(rule)) {
				continue;
			}
			candidates.push({ rule, index });
		}
		return candidates;
	}

	// Keep only the last successful selection for this pane. A layout event can
	// move the same widgets without re-reading their Markdown. Dataview queries
	// may depend on other notes, so they still run on every normal refresh.
	private canReuseMatches(previous: Match[], candidates: Candidate[]): boolean {
		return previous.length === candidates.length && previous.every((match, i) => {
			const { rule, index } = candidates[i];
			if (match.index !== index || match.rule !== rule || rule.type === RuleType.Dataview) return false;
			if (rule.contentSource !== ContentSource.File) return match.contentText === rule.footerText;
			const template = match.template;
			if (!template || !rule.footerFilePath) return false;
			const file = this.app.vault.getFileByPath(rule.footerFilePath);
			return file === template.file && file.stat.mtime === template.mtime && file.stat.size === template.size;
		});
	}

	private async _getApplicableRulesAndContent(filePath: string, candidates?: Candidate[]): Promise<Match[]> {
		const file = this.app.vault.getAbstractFileByPath(filePath);
		if (!(file instanceof TFile)) return [];
		const rules = candidates ?? this.selectRules(file, this.app.metadataCache.getFileCache(file));
		const matches: Match[] = [];
		for (const { rule, index } of rules) {
			if (rule.type === RuleType.Dataview) {
				const result = await this._checkDataviewMatch(file, rule.dataviewQuery || '');
				if (rule.negated ? result : !result) continue;
			}
			matches.push(await this._fetchContentForRule(rule, index));
		}
		return matches;
	}

	private _checkFolderMatch(file: TFile, rule: { path?: string, recursive?: boolean }): boolean {
		if (rule.path === undefined) return false;
		const ruleRecursive = rule.recursive === undefined ? true : rule.recursive;

		if (rule.path === "") { // Matches all files
			return true;
		} else if (rule.path === "/") { // Matches root folder
			return ruleRecursive ? true : (file.parent?.isRoot() ?? false);
		} else {
			const normalizedRuleFolderPath = rule.path.endsWith('/') ? rule.path.slice(0, -1) : rule.path;
			if (ruleRecursive) {
				return file.path.startsWith(normalizedRuleFolderPath + '/');
			} else {
				return file.parent?.path === normalizedRuleFolderPath;
			}
		}
	}

	private _checkTagMatch(fileTags: string[] | null, rule: { tag?: string, includeSubtags?: boolean }): boolean {
		if (!rule.tag || !fileTags) return false;
		const ruleTag = rule.tag;
		const includeSubtags = rule.includeSubtags ?? false;
		for (const fileTag of fileTags) {
			if (includeSubtags) {
				if (fileTag === ruleTag || fileTag.startsWith(ruleTag + '/')) {
					return true;
				}
			} else {
				if (fileTag === ruleTag) {
					return true;
				}
			}
		}
		return false;
	}

	private _checkPropertyMatch(frontmatter: Record<string, unknown> | undefined, rule: { propertyName?: string, propertyValue?: string }): boolean {
		if (!rule.propertyName || !frontmatter) return false;
		const propertyKey = rule.propertyName;
		const expectedPropertyValue = rule.propertyValue;
		const actualPropertyValue = frontmatter[propertyKey];

		// If the property exists in frontmatter
		if (actualPropertyValue !== undefined && actualPropertyValue !== null) {
			// If no expected value is specified, match any file that has this property
			if (!expectedPropertyValue || expectedPropertyValue.trim() === '') {
				return true;
			}
			
			// Smart Property Links Logic
			if (this.settings.smartPropertyLinks) {
				const resolveFile = (val: string) => {
					if (!val) return null;
					let linktext = val.trim();
					// Basic wiki-link cleaning: [[Link|Alias]] -> Link
					if (linktext.startsWith('[[') && linktext.endsWith(']]')) {
						linktext = linktext.substring(2, linktext.length - 2);
						const pipeIndex = linktext.indexOf('|');
						if (pipeIndex >= 0) {
							linktext = linktext.substring(0, pipeIndex);
						}
					}
					return this.app.metadataCache.getFirstLinkpathDest(linktext, '');
				};

				const expectedFile = resolveFile(expectedPropertyValue);
				if (expectedFile) {
					const checkValue = (val: unknown) => {
						if (typeof val !== 'string') return false;
						const actualFile = resolveFile(val);
						return actualFile !== null && actualFile.path === expectedFile.path;
					};

					if (Array.isArray(actualPropertyValue)) {
						if (actualPropertyValue.some(checkValue)) return true;
					} else {
						if (checkValue(actualPropertyValue)) return true;
					}
				}
			}
			
			// Otherwise, check for exact value match
			if (typeof actualPropertyValue === 'string') {
				return actualPropertyValue === expectedPropertyValue;
			} else if (Array.isArray(actualPropertyValue)) {
				// For arrays, check if the expected value is one of the items
				return actualPropertyValue.map(String).includes(expectedPropertyValue);
			} else if (typeof actualPropertyValue === 'number' || typeof actualPropertyValue === 'boolean') {
				return String(actualPropertyValue) === expectedPropertyValue;
			}
		}
		return false;
	}

	/**
	 * Checks if a file matches a Dataview query rule
	 * @param file The file to check against the dataview query
	 * @param query The dataview query string
	 * @returns True if the file matches the dataview query, false otherwise
	 */
	private async _checkDataviewMatch(file: TFile, query: string): Promise<boolean> {
		// Check if dataview plugin exists
		// @ts-expect-error - Access plugins using bracket notation
		const dataviewPlugin = this.app.plugins.plugins?.dataview;
		if (!dataviewPlugin) {
			console.warn("VirtualFooter: Dataview plugin is required for dataview rules but is not installed or enabled.");
			return false;
		}
		
		try {
			const dataviewApi = dataviewPlugin.api;
			if (!dataviewApi) {
				console.warn("VirtualFooter: Cannot access Dataview API.");
				return false;
			}
			
			// Execute the query against the active file
			const results = await dataviewApi.query(query, file.path);

			// Dataview API returns a Success object with a 'successful' flag and 'value' property
			if (!results || !results.successful || !results.value || !Array.isArray(results.value.values)) {
				// If the query did not return valid results, log and return false
				console.warn(`VirtualFooter: Dataview query did not return valid results for query: ${query} in file: ${file.path} Dataview error:`, results);
				return false;
			}

			// Extract file paths from the results
			const resultPaths: string[] = [];
			for (const page of results.value.values) {
				if (page.path) {
					resultPaths.push(page.path);
			 }
			}

			// Check if current file path is in the results
			return resultPaths.includes(file.path);
		} catch (error) {
			console.error(`VirtualFooter: Error executing Dataview query: ${query}`, error);
			return false;
		}
	}

	private async _fetchContentForRule(rule: Rule, index: number): Promise<Match> {
		if (rule.contentSource === ContentSource.File && rule.footerFilePath) {
			const file = this.app.vault.getAbstractFileByPath(rule.footerFilePath);
			if (file instanceof TFile) {
				try {
					const { mtime, size } = file.stat;
					const contentText = await this.app.vault.cachedRead(file);
					return { rule, index, contentText, template: { file, mtime, size } };
				} catch (error) {
					console.error(`VirtualFooter: Error reading content file ${rule.footerFilePath}`, error);
					return { rule, index, contentText: `<!-- Error reading content file: ${rule.footerFilePath} -->` };
				}
			} else {
				console.warn(`VirtualFooter: Content file not found for rule: ${rule.footerFilePath}`);
				return { rule, index, contentText: `<!-- Content file not found: ${rule.footerFilePath} -->` };
			}
		}
		return { rule, index, contentText: rule.footerText || '' };
	}

	/**
	 * Attaches event handlers to the injected content for internal link navigation.
	 * @param container The HTMLElement containing the rendered Markdown.
	 * @param sourcePath The path of the file where the content is injected, for link resolution.
	 * @param component The Obsidian Component associated with this content, for event registration.
	 */
	public attachInternalLinkHandlers(container: HTMLElement, sourcePath: string, component: Component): void {
		// A group may move between Reading View and Live Preview without remounting.
		const useNativeLinks = (event: MouseEvent) => event.defaultPrevented || !!container.closest('.markdown-reading-view');

		// Handle left-click on internal links and external file links
		component.registerDomEvent(container, 'click', (event: MouseEvent) => {
			if (event.button !== 0 || useNativeLinks(event)) return; // Only handle left-clicks
			const target = event.target as HTMLElement;
			
			const linkElement = target.closest('a.internal-link') as HTMLAnchorElement;
			if (linkElement) {
				event.preventDefault(); // Prevent default link navigation
				const href = linkElement.dataset.href;
				if (href) {
					const inNewPane = event.ctrlKey || event.metaKey; // Open in new pane if Ctrl/Cmd is pressed
					void this.app.workspace.openLinkText(href, sourcePath, inNewPane);
				}
				return;
			}

			// Handle external file links which don't work natively in Live Preview injected content
			const externalLink = target.closest('a.external-link') as HTMLAnchorElement;
			if (externalLink && externalLink.href.startsWith('file:')) {
				event.preventDefault();
				window.open(externalLink.href);
			}
		});

		// Handle middle-click (auxclick) on internal links to open in a new pane
		component.registerDomEvent(container, 'auxclick', (event: MouseEvent) => {
			if (event.button !== 1 || useNativeLinks(event)) return; // Only handle middle-clicks
			const target = event.target as HTMLElement;
			const linkElement = target.closest('a.internal-link') as HTMLAnchorElement;
			if (linkElement) {
				event.preventDefault();
				const href = linkElement.dataset.href;
				if (href) {
					void this.app.workspace.openLinkText(href, sourcePath, true); // Always open in new pane for middle-click
				}
				return;
			}

			// Handle external file links which don't work natively in Live Preview injected content
			const externalLink = target.closest('a.external-link') as HTMLAnchorElement;
			if (externalLink && externalLink.href.startsWith('file:')) {
				event.preventDefault();
				window.open(externalLink.href);
			}
		});
	}

	/**
	 * Loads plugin settings from storage, migrating old formats if necessary.
	 */
	async loadSettings() {
		const loadedData = await this.loadData();
		// Start with a deep copy of default settings to ensure all fields are present
		this.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

		if (loadedData) {
			// Handle potential old global renderLocation setting for migration
			const oldGlobalRenderLocation = loadedData.renderLocation as RenderLocation | undefined;

			if (loadedData.rules && Array.isArray(loadedData.rules)) {
				this.settings.rules = loadedData.rules.map((loadedRule: Record<string, unknown>) =>
					this._migrateRule(loadedRule, oldGlobalRenderLocation)
				);
			}
			// Load the new refreshOnFileOpen setting if it exists in loadedData
			if (typeof loadedData.refreshOnFileOpen === 'boolean') {
				this.settings.refreshOnFileOpen = loadedData.refreshOnFileOpen;
			}
			// Load the new renderInSourceMode setting if it exists
			if (typeof loadedData.renderInSourceMode === 'boolean') {
				this.settings.renderInSourceMode = loadedData.renderInSourceMode;
			}
			// Load the new refreshOnMetadataChange setting if it exists
			if (typeof loadedData.refreshOnMetadataChange === 'boolean') {
				this.settings.refreshOnMetadataChange = loadedData.refreshOnMetadataChange;
			}
			// Load the new smartPropertyLinks setting if it exists
			if (typeof loadedData.smartPropertyLinks === 'boolean') {
				this.settings.smartPropertyLinks = loadedData.smartPropertyLinks;
			}
			// Load the new enableEmbedRendering setting if it exists
			if (typeof loadedData.enableEmbedRendering === 'boolean') {
				this.settings.enableEmbedRendering = loadedData.enableEmbedRendering;
			}
			// Load the new enableCanvasRendering setting if it exists
			if (typeof loadedData.enableCanvasRendering === 'boolean') {
				this.settings.enableCanvasRendering = loadedData.enableCanvasRendering;
			}
			// Load the new debugEmbedCanvas setting if it exists
			if (typeof loadedData.debugEmbedCanvas === 'boolean') {
				this.settings.debugEmbedCanvas = loadedData.debugEmbedCanvas;
			}
		}

		// Ensure there's at least one rule, and all rules are normalized
		if (!this.settings.rules || this.settings.rules.length === 0) {
			// If no rules exist, add a default one
			this.settings.rules = [JSON.parse(JSON.stringify(DEFAULT_SETTINGS.rules[0]))];
			this.normalizeRule(this.settings.rules[0]);
		} else {
			// Normalize all existing rules
			this.settings.rules.forEach(rule => this.normalizeRule(rule));
		}
		// Ensure global settings are definitely booleans
		if (typeof this.settings.refreshOnFileOpen !== 'boolean') {
			this.settings.refreshOnFileOpen = DEFAULT_SETTINGS.refreshOnFileOpen!;
		}
		if (typeof this.settings.renderInSourceMode !== 'boolean') {
			this.settings.renderInSourceMode = DEFAULT_SETTINGS.renderInSourceMode!;
		}
		if (typeof this.settings.refreshOnMetadataChange !== 'boolean') {
			this.settings.refreshOnMetadataChange = DEFAULT_SETTINGS.refreshOnMetadataChange!;
		}
		if (typeof this.settings.smartPropertyLinks !== 'boolean') {
			this.settings.smartPropertyLinks = DEFAULT_SETTINGS.smartPropertyLinks!;
		}
		if (typeof this.settings.enableEmbedRendering !== 'boolean') {
			this.settings.enableEmbedRendering = DEFAULT_SETTINGS.enableEmbedRendering!;
		}
		if (typeof this.settings.enableCanvasRendering !== 'boolean') {
			this.settings.enableCanvasRendering = DEFAULT_SETTINGS.enableCanvasRendering!;
		}
		if (typeof this.settings.debugEmbedCanvas !== 'boolean') {
			this.settings.debugEmbedCanvas = DEFAULT_SETTINGS.debugEmbedCanvas!;
		}
	}

	/**
	 * Migrates a rule from an older settings format to the current Rule interface.
	 * @param loadedRule The rule object loaded from storage.
	 * @param globalRenderLocation An optional global render location from a very old settings format.
	 * @returns A migrated and normalized Rule object.
	 */
	private _migrateRule(loadedRule: Record<string, unknown>, globalRenderLocation?: RenderLocation): Rule {
		const hasNegated = Object.prototype.hasOwnProperty.call(loadedRule, 'negated');
		const migratedNegated = hasNegated
			? normalizeBoolean(loadedRule.negated, false)
			: (DEFAULT_SETTINGS.rules[0].negated ?? false);

		// Determine rule type, defaulting if ambiguous
		let type: RuleType;
		const ruleTypes = Object.keys(RuleType).map(key => RuleType[key as keyof typeof RuleType]);
		const contentSources = Object.keys(ContentSource).map(key => ContentSource[key as keyof typeof ContentSource]);
		const renderLocations = Object.keys(RenderLocation).map(key => RenderLocation[key as keyof typeof RenderLocation]);
		const loadedType = loadedRule.type;
		if (typeof loadedType === 'string' && ruleTypes.includes(loadedType as RuleType)) {
			type = loadedType as RuleType;
		} else if (typeof loadedRule.folderPath === 'string') { // Legacy field
			type = RuleType.Folder;
		} else {
			type = DEFAULT_SETTINGS.rules[0].type;
		}

		// Determine content source, defaulting if ambiguous
		let contentSource: ContentSource;
		const loadedContentSource = loadedRule.contentSource;
		if (typeof loadedContentSource === 'string' && contentSources.includes(loadedContentSource as ContentSource)) {
			contentSource = loadedContentSource as ContentSource;
		} else {
			// If folderPath existed (legacy) and contentSource is undefined, it was likely Text
			contentSource = (typeof loadedRule.folderPath === 'string' && loadedRule.contentSource === undefined)
				? ContentSource.Text
				: DEFAULT_SETTINGS.rules[0].contentSource;
		}

		const migratedRule: Rule = {
			name: typeof loadedRule.name === 'string' && loadedRule.name ? loadedRule.name : DEFAULT_SETTINGS.rules[0].name,
			enabled: typeof loadedRule.enabled === 'boolean' ? loadedRule.enabled : DEFAULT_SETTINGS.rules[0].enabled,
			type: type,
			negated: migratedNegated,
			contentSource: contentSource,
			footerText: typeof loadedRule.footerText === 'string' ? loadedRule.footerText : '', // Retain name for compatibility
			renderLocation: (typeof loadedRule.renderLocation === 'string' && renderLocations.includes(loadedRule.renderLocation as RenderLocation))
				? loadedRule.renderLocation as RenderLocation
				: globalRenderLocation || DEFAULT_SETTINGS.rules[0].renderLocation,
			recursive: typeof loadedRule.recursive === 'boolean' ? loadedRule.recursive : true,
			showInSeparateTab: typeof loadedRule.showInSeparateTab === 'boolean' ? loadedRule.showInSeparateTab : false,
			sidebarTabName: typeof loadedRule.sidebarTabName === 'string' ? loadedRule.sidebarTabName : '',
			multiConditionLogic: loadedRule.multiConditionLogic === 'all' ? 'all' : 'any',
			renderAboveProperties: typeof loadedRule.renderAboveProperties === 'boolean' ? loadedRule.renderAboveProperties : undefined,
			renderAboveBacklinks: typeof loadedRule.renderAboveBacklinks === 'boolean' ? loadedRule.renderAboveBacklinks : undefined,
			sectionHeaderText: typeof loadedRule.sectionHeaderText === 'string' ? loadedRule.sectionHeaderText : '',
			sectionHeaderLevel: typeof loadedRule.sectionHeaderLevel === 'string' ? loadedRule.sectionHeaderLevel : 'h2',
			sectionHeaderPlacement: loadedRule.sectionHeaderPlacement === 'bottom' ? 'bottom' : 'top',
			dataviewQuery: typeof loadedRule.dataviewQuery === 'string' ? loadedRule.dataviewQuery : '',
			footerFilePath: typeof loadedRule.footerFilePath === 'string' ? loadedRule.footerFilePath : '', // Retained name for compatibility
			showInPopover: typeof loadedRule.showInPopover === 'boolean' ? loadedRule.showInPopover : true,
			showInEmbed: typeof loadedRule.showInEmbed === 'boolean' ? loadedRule.showInEmbed : true,
			showInCanvas: typeof loadedRule.showInCanvas === 'boolean' ? loadedRule.showInCanvas : true,
		};

		// Populate type-specific fields
		if (migratedRule.type === RuleType.Folder) {
			migratedRule.path = typeof loadedRule.path === 'string' ? loadedRule.path :
				(typeof loadedRule.folderPath === 'string' ? loadedRule.folderPath : DEFAULT_SETTINGS.rules[0].path);
		} else if (migratedRule.type === RuleType.Tag) {
			migratedRule.tag = typeof loadedRule.tag === 'string' ? loadedRule.tag : '';
			migratedRule.includeSubtags = typeof loadedRule.includeSubtags === 'boolean' ? loadedRule.includeSubtags : false;
		} else if (migratedRule.type === RuleType.Property) {
			migratedRule.propertyName = typeof loadedRule.propertyName === 'string' ? loadedRule.propertyName : '';
			migratedRule.propertyValue = typeof loadedRule.propertyValue === 'string' ? loadedRule.propertyValue : '';
		} else if (migratedRule.type === RuleType.Multi) {
			migratedRule.conditions = Array.isArray(loadedRule.conditions)
				? loadedRule.conditions.map((condition: Record<string, unknown>) => ({
					type: condition.type as 'folder' | 'tag' | 'property',
					negated: normalizeBoolean(condition.negated, false),
					path: condition.path as string | undefined,
					recursive: condition.recursive as boolean | undefined,
					tag: condition.tag as string | undefined,
					includeSubtags: condition.includeSubtags as boolean | undefined,
					propertyName: condition.propertyName as string | undefined,
					propertyValue: condition.propertyValue as string | undefined,
				}))
				: [];
		}

		// Populate content source-specific fields
		if (migratedRule.contentSource === ContentSource.File) {
			migratedRule.footerFilePath = typeof loadedRule.footerFilePath === 'string' ? loadedRule.footerFilePath : ''; // Retained name for compatibility
		}
		return migratedRule; // Normalization will happen after migration
	}

	/**
	 * Normalizes a rule object, ensuring all required fields are present and defaults are applied.
	 * Also cleans up fields that are not relevant to the rule's current type or content source.
	 * @param rule The rule to normalize.
	 */
	public normalizeRule(rule: Rule): void {
		// Create a copy of the rule to preserve original values during cleanup
		const originalRule = { ...rule };

		// Ensure basic fields have default values
		rule.name = rule.name === undefined ? DEFAULT_SETTINGS.rules[0].name : rule.name;
		rule.enabled = typeof rule.enabled === 'boolean' ? rule.enabled : DEFAULT_SETTINGS.rules[0].enabled!;
		rule.type = rule.type || DEFAULT_SETTINGS.rules[0].type;
		rule.negated = normalizeBoolean(originalRule.negated, DEFAULT_SETTINGS.rules[0].negated ?? false);

		// Clean up all type-specific fields before re-populating
		delete rule.path;
		delete rule.recursive;
		delete rule.tag;
		delete rule.includeSubtags;
		delete rule.propertyName;
		delete rule.propertyValue;
		delete rule.conditions;
		delete rule.multiConditionLogic;
		delete rule.dataviewQuery;

		// Normalize based on RuleType, using values from the original rule if they exist
		if (rule.type === RuleType.Folder) {
			rule.path = originalRule.path === undefined ? (DEFAULT_SETTINGS.rules[0].path || '') : originalRule.path;
			// 'recursive' is always true if path is "" (all files)
			rule.recursive = rule.path === "" ? true : (typeof originalRule.recursive === 'boolean' ? originalRule.recursive : true);
		} else if (rule.type === RuleType.Tag) {
			rule.tag = originalRule.tag === undefined ? '' : originalRule.tag;
			rule.includeSubtags = typeof originalRule.includeSubtags === 'boolean' ? originalRule.includeSubtags : false;
		} else if (rule.type === RuleType.Property) {
			rule.propertyName = originalRule.propertyName === undefined ? '' : originalRule.propertyName;
			rule.propertyValue = originalRule.propertyValue === undefined ? '' : originalRule.propertyValue;
		} else if (rule.type === RuleType.Multi) {
			rule.conditions = Array.isArray(originalRule.conditions)
				? originalRule.conditions.map((condition) => ({
					...condition,
					negated: normalizeBoolean(condition.negated, false),
				}))
				: [];
			rule.multiConditionLogic = originalRule.multiConditionLogic === 'all' ? 'all' : 'any';
		} else if (rule.type === RuleType.Dataview) {
			rule.dataviewQuery = originalRule.dataviewQuery === undefined ? '' : originalRule.dataviewQuery;
		}

		// Normalize content source and related fields
		rule.contentSource = originalRule.contentSource || DEFAULT_SETTINGS.rules[0].contentSource;
		rule.footerText = originalRule.footerText || ''; // Retain name for compatibility
		rule.renderLocation = originalRule.renderLocation || DEFAULT_SETTINGS.rules[0].renderLocation;

		if (rule.contentSource === ContentSource.File) {
			rule.footerFilePath = originalRule.footerFilePath || ''; // Retain name for compatibility
		} else { // ContentSource.Text
			delete rule.footerFilePath;
		}

		// Normalize sidebar-specific fields
		if (rule.renderLocation === RenderLocation.Sidebar) {
			rule.showInSeparateTab = typeof originalRule.showInSeparateTab === 'boolean' ? originalRule.showInSeparateTab : false;
			rule.sidebarTabName = originalRule.sidebarTabName || '';
		} else {
			delete rule.showInSeparateTab;
			delete rule.sidebarTabName;
		}

		// Normalize positioning fields based on render location
		if (rule.renderLocation === RenderLocation.Header) {
			rule.renderAboveProperties = typeof originalRule.renderAboveProperties === 'boolean' ? originalRule.renderAboveProperties : false;
			delete rule.renderAboveBacklinks;
			delete rule.sectionHeaderText;
			delete rule.sectionHeaderLevel;
			delete rule.sectionHeaderPlacement;
		} else if (rule.renderLocation === RenderLocation.Footer) {
			rule.renderAboveBacklinks = typeof originalRule.renderAboveBacklinks === 'boolean' ? originalRule.renderAboveBacklinks : false;
			delete rule.renderAboveProperties;
			delete rule.sectionHeaderText;
			delete rule.sectionHeaderLevel;
			delete rule.sectionHeaderPlacement;
		} else if (rule.renderLocation === RenderLocation.SectionHeader) {
			rule.sectionHeaderText = originalRule.sectionHeaderText || '';
			rule.sectionHeaderLevel = /^h[1-6]$/.test(originalRule.sectionHeaderLevel || '') ? originalRule.sectionHeaderLevel : 'h2';
			rule.sectionHeaderPlacement = originalRule.sectionHeaderPlacement === 'bottom' ? 'bottom' : 'top';
			delete rule.renderAboveProperties;
			delete rule.renderAboveBacklinks;
		} else {
			delete rule.renderAboveProperties;
			delete rule.renderAboveBacklinks;
			delete rule.sectionHeaderText;
			delete rule.sectionHeaderLevel;
			delete rule.sectionHeaderPlacement;
		}

		// Normalize popover visibility setting
		rule.showInPopover = typeof originalRule.showInPopover === 'boolean' ? originalRule.showInPopover : true;
		rule.showInEmbed = typeof originalRule.showInEmbed === 'boolean' ? originalRule.showInEmbed : true;
		rule.showInCanvas = typeof originalRule.showInCanvas === 'boolean' ? originalRule.showInCanvas : true;
	}

	/**
	 * Saves the current plugin settings to storage and triggers a view refresh.
	 */
	async saveSettings() {
		// Ensure all rules are normalized before saving
		this.settings.rules.forEach(rule => this.normalizeRule(rule));
		await this.saveData(this.settings);
		if (this.disposed) return;
		this.registerDynamicViews(); // Re-register views in case names/rules changed
		this.scheduleRefresh(true);
	}

	async activateView(viewId: string) {
		const existing = this.app.workspace.getLeavesOfType(viewId)[0];
		if (existing) return this.app.workspace.revealLeaf(existing);

		const leaf = this.app.workspace.getRightLeaf(true);
		if (leaf) {
			await leaf.setViewState({
				type: viewId,
				active: true,
			});

			await this.app.workspace.revealLeaf(leaf);
		}
	}

	private activateAllSidebarViews() {
		void this.activateView(VIRTUAL_CONTENT_VIEW_TYPE);
		this.settings.rules.forEach((rule, index) => {
			if (rule.enabled && rule.renderLocation === RenderLocation.Sidebar && rule.showInSeparateTab) {
				void this.activateView(this.getSeparateViewId(index));
			}
		});
	}

	private updateAllSidebarViews() {
		// Include separate tabs whose rule has just been deleted or moved.
		this.app.workspace.iterateAllLeaves(leaf => {
			if (leaf.view instanceof VirtualContentView) leaf.view.update();
		});
	}

	public getLastSidebarContent(): SidebarContent | null {
		return this.lastSidebarContent;
	}

	public getSeparateTabContent(viewId: string): SidebarContent | null {
		return this.lastSeparateTabContents.get(viewId) || null;
	}

	private getSeparateViewId(ruleIndex: number): string {
		return `${VIRTUAL_CONTENT_SEPARATE_VIEW_TYPE_PREFIX}${ruleIndex}`;
	}

	private registeredSidebarIds = new Set<string>();

	private registerDynamicViews() {
		this.settings.rules.forEach((rule, index) => {
			if (rule.renderLocation === RenderLocation.Sidebar && rule.showInSeparateTab) {
				const viewId = this.getSeparateViewId(index);
				if (this.registeredSidebarIds.has(viewId)) return;
				this.registerView(viewId, leaf => {
					const name = this.settings.rules[index]?.sidebarTabName?.trim() || 'Rule ' + (index + 1);
					return new VirtualContentView(leaf, this, viewId, 'Virtual Content: ' + name, () => this.getSeparateTabContent(viewId));
				});
				this.registeredSidebarIds.add(viewId);
			}
		});
	}
}

// --- Settings Tab Class ---

type RuleEditorProviders = {
	getAvailableFolderPaths: () => Set<string>;
	getAvailableTags: () => Set<string>;
	getAvailableMarkdownFilePaths: () => Set<string>;
	getAvailablePropertyNames: () => Set<string>;
};

type RuleEditorOptions = {
	title: string;
	onSave: (rule: Rule) => Promise<void> | void;
	onCancel?: () => void;
	providers: RuleEditorProviders;
};

class RuleEditorModal extends Modal {
	private workingRule: Rule;
	private didSave = false;

	constructor(app: App, private plugin: VirtualFooterPlugin, rule: Rule, private options: RuleEditorOptions) {
		super(app);
		this.workingRule = RuleEditorModal.cloneRule(rule);
		this.setTitle(options.title);
	}

	onOpen(): void {
		this.modalEl.addClass('mod-lg');
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.didSave) {
			this.options.onCancel?.();
		}
	}

	private static cloneRule(rule: Rule): Rule {
		return JSON.parse(JSON.stringify(rule));
	}

	private render(): void {
		this.contentEl.empty();
		this.renderRuleEditor(this.contentEl);
		this.renderButtons(this.contentEl);
	}

	private renderButtons(containerEl: HTMLElement): void {
		const buttonsEl = containerEl.createDiv({ cls: 'modal-button-container' });
		new ButtonComponent(buttonsEl)
			.setButtonText('Save')
			.setCta()
			.onClick(() => void this.handleSave());
		new ButtonComponent(buttonsEl)
			.setButtonText('Cancel')
			.onClick(() => this.close());
	}

	private async handleSave(): Promise<void> {
		this.didSave = true;
		this.plugin.normalizeRule(this.workingRule);
		await this.options.onSave(this.workingRule);
		this.close();
	}

	private renderRuleEditor(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setName('Rule name')
			.setDesc('A descriptive name for this rule.')
			.addText(text => text
				.setPlaceholder('e.g., Project notes footer')
				.setValue(this.workingRule.name || '')
				.onChange((value) => {
					this.workingRule.name = value;
				}));

		new Setting(containerEl)
			.setName('Enabled')
			.setDesc('If disabled, this rule will not be applied.')
			.addToggle(toggle => toggle
				.setValue(this.workingRule.enabled ?? true)
				.onChange((value) => {
					this.workingRule.enabled = value;
				}));

		new Setting(containerEl)
			.setName('Rule type')
			.setDesc('Apply this rule based on folder, tag, property, or a combination.')
			.addDropdown(dropdown => dropdown
				.addOption(RuleType.Folder, 'Folder')
				.addOption(RuleType.Tag, 'Tag')
				.addOption(RuleType.Property, 'Property')
				.addOption(RuleType.Multi, 'Multi-condition')
				.addOption(RuleType.Dataview, 'Dataview')
				.setValue(this.workingRule.type)
				.onChange((value: string) => {
					this.workingRule.type = value as RuleType;
					if (this.workingRule.type === RuleType.Multi && !this.workingRule.conditions) {
						this.workingRule.conditions = [];
					}
					this.plugin.normalizeRule(this.workingRule);
					this.render();
				}));

		this.renderTypeSpecificControls(containerEl);

		new Setting(containerEl)
			.setName('Content source')
			.setDesc('Where to get the content from: direct text input or a separate Markdown file.')
			.addDropdown(dropdown => dropdown
				.addOption(ContentSource.Text, 'Direct text')
				.addOption(ContentSource.File, 'Markdown file')
				.setValue(this.workingRule.contentSource || ContentSource.Text)
				.onChange((value: string) => {
					this.workingRule.contentSource = value as ContentSource;
					this.plugin.normalizeRule(this.workingRule);
					this.render();
				}));

		if (this.workingRule.contentSource === ContentSource.File) {
			new Setting(containerEl)
				.setName('Content file path')
				.setDesc('Path to the .md file to use as content (e.g., "templates/common-footer.md").')
				.addText(text => {
					text.setPlaceholder('e.g., templates/common-footer.md')
						.setValue(this.workingRule.footerFilePath || '')
						.onChange((value) => {
							this.workingRule.footerFilePath = value;
						});
					new MultiSuggest(text.inputEl, this.options.providers.getAvailableMarkdownFilePaths(), (selectedPath) => {
						this.workingRule.footerFilePath = selectedPath;
						text.setValue(selectedPath);
					}, this.plugin.app);
				});
		} else {
			new Setting(containerEl)
				.setName('Content text')
				.setDesc('Markdown text to display. This will be rendered.')
				.addTextArea(text => text
					.setPlaceholder('Enter your markdown content here...')
					.setValue(this.workingRule.footerText || '')
					.onChange((value) => {
						this.workingRule.footerText = value;
					}));
		}

		new Setting(containerEl)
			.setName('Render location')
			.setDesc('Choose whether this rule renders its content in the note header, footer, a selected section, or a dedicated sidebar tab.')
			.addDropdown(dropdown => dropdown
				.addOption(RenderLocation.Footer, 'Footer')
				.addOption(RenderLocation.Header, 'Header')
				.addOption(RenderLocation.SectionHeader, 'Section header')
				.addOption(RenderLocation.Sidebar, 'Sidebar')
				.setValue(this.workingRule.renderLocation || RenderLocation.Footer)
				.onChange((value: string) => {
					this.workingRule.renderLocation = value as RenderLocation;
					this.plugin.normalizeRule(this.workingRule);
					this.render();
				}));

		this.renderLocationSpecificControls(containerEl);

		new Setting(containerEl)
			.setName('Show in popover views')
			.setDesc('If enabled, this rule\'s content will be shown when viewing notes in hover popovers.')
			.addToggle(toggle => toggle
				.setValue(this.workingRule.showInPopover !== undefined ? this.workingRule.showInPopover : true)
				.onChange((value) => {
					this.workingRule.showInPopover = value;
				}));

		new Setting(containerEl)
			.setName('Show in embedded notes')
			.setDesc('If enabled, this rule\'s content will be shown inside embedded notes such as ![[Link]].')
			.addToggle(toggle => toggle
				.setValue(this.workingRule.showInEmbed !== undefined ? this.workingRule.showInEmbed : true)
				.onChange((value) => {
					this.workingRule.showInEmbed = value;
				}));

		new Setting(containerEl)
			.setName('Show in canvas cards')
			.setDesc('If enabled, this rule\'s content will be shown inside note cards on Canvas.')
			.addToggle(toggle => toggle
				.setValue(this.workingRule.showInCanvas !== undefined ? this.workingRule.showInCanvas : true)
				.onChange((value) => {
					this.workingRule.showInCanvas = value;
				}));
	}

	private renderTypeSpecificControls(containerEl: HTMLElement): void {
		if (this.workingRule.type === RuleType.Folder) {
			new Setting(containerEl)
				.setName('Condition')
				.setDesc('Choose whether this condition should be met or not met.')
				.addDropdown(dropdown => dropdown
					.addOption('is', 'is')
					.addOption('not', 'not')
					.setValue(this.workingRule.negated ? 'not' : 'is')
					.onChange((value: string) => {
						this.workingRule.negated = value === 'not';
					}));

			new Setting(containerEl)
				.setName('Folder path')
				.setDesc('Leave empty for all files, "/" for root, or "FolderName/" for a specific folder.')
				.addText(text => {
					text.setPlaceholder('e.g., Meetings/, /, or empty for all')
						.setValue(this.workingRule.path || '')
						.onChange((value) => {
							this.workingRule.path = value;
							this.plugin.normalizeRule(this.workingRule);
							this.render();
						});
					new MultiSuggest(text.inputEl, this.options.providers.getAvailableFolderPaths(), (selectedPath) => {
						this.workingRule.path = selectedPath;
						this.plugin.normalizeRule(this.workingRule);
						text.setValue(selectedPath);
						this.render();
					}, this.plugin.app);
				});

			new Setting(containerEl)
				.setName('Include subfolders (recursive)')
				.setDesc('If enabled, the rule applies to files in subfolders.')
				.addToggle(toggle => {
					toggle.setValue(this.workingRule.recursive ?? true)
						.onChange((value) => {
							this.workingRule.recursive = value;
						});
					if (this.workingRule.path === '') {
						toggle.setDisabled(true);
					}
				});
		} else if (this.workingRule.type === RuleType.Tag) {
			new Setting(containerEl)
				.setName('Condition')
				.setDesc('Choose whether this condition should be met or not met.')
				.addDropdown(dropdown => dropdown
					.addOption('is', 'is')
					.addOption('not', 'not')
					.setValue(this.workingRule.negated ? 'not' : 'is')
					.onChange((value: string) => {
						this.workingRule.negated = value === 'not';
					}));

			new Setting(containerEl)
				.setName('Tag value')
				.setDesc('Tag to match (without the # prefix).')
				.addText(text => {
					text.setPlaceholder('e.g., important or project/alpha')
						.setValue(this.workingRule.tag || '')
						.onChange((value) => {
							this.workingRule.tag = value.startsWith('#') ? value.substring(1) : value;
						});
					new MultiSuggest(text.inputEl, this.options.providers.getAvailableTags(), (selectedTag) => {
						const normalizedTag = selectedTag.startsWith('#') ? selectedTag.substring(1) : selectedTag;
						this.workingRule.tag = normalizedTag;
						text.setValue(normalizedTag);
					}, this.plugin.app);
				});

			new Setting(containerEl)
				.setName('Include subtags')
				.setDesc('If enabled, a rule for "tag" applies to "tag/subtag" values.')
				.addToggle(toggle => toggle
					.setValue(this.workingRule.includeSubtags ?? false)
					.onChange((value) => {
						this.workingRule.includeSubtags = value;
					}));
		} else if (this.workingRule.type === RuleType.Property) {
			new Setting(containerEl)
				.setName('Condition')
				.setDesc('Choose whether this condition should be met or not met.')
				.addDropdown(dropdown => dropdown
					.addOption('is', 'is')
					.addOption('not', 'not')
					.setValue(this.workingRule.negated ? 'not' : 'is')
					.onChange((value: string) => {
						this.workingRule.negated = value === 'not';
					}));

			new Setting(containerEl)
				.setName('Property name')
				.setDesc('The name of the Obsidian property to match.')
				.addText(text => {
					text.setPlaceholder('e.g., status, type, author')
						.setValue(this.workingRule.propertyName || '')
						.onChange((value) => {
							this.workingRule.propertyName = value;
						});
					new MultiSuggest(text.inputEl, this.options.providers.getAvailablePropertyNames(), (selectedName) => {
						this.workingRule.propertyName = selectedName;
						text.setValue(selectedName);
					}, this.plugin.app);
				});

			new Setting(containerEl)
				.setName('Property value')
				.setDesc('Leave empty to match any file that has the property.')
				.addText(text => text
					.setPlaceholder('e.g., complete, article, John Doe')
					.setValue(this.workingRule.propertyValue || '')
					.onChange((value) => {
						this.workingRule.propertyValue = value;
					}));
		} else if (this.workingRule.type === RuleType.Multi) {
			this.renderMultiConditionControls(containerEl);
		} else if (this.workingRule.type === RuleType.Dataview) {
			new Setting(containerEl)
				.setName('Condition')
				.setDesc('Choose whether this condition should be met or not met.')
				.addDropdown(dropdown => dropdown
					.addOption('is', 'is')
					.addOption('not', 'not')
					.setValue(this.workingRule.negated ? 'not' : 'is')
					.onChange((value: string) => {
						this.workingRule.negated = value === 'not';
					}));

			new Setting(containerEl)
				.setName('Dataview query')
				.setDesc('Enter a Dataview LIST query to match notes where this rule should apply.')
				.addTextArea(text => text
					.setPlaceholder('LIST FROM "References/Authors" WHERE startswith(file.name, "Example")')
					.setValue(this.workingRule.dataviewQuery || '')
					.onChange((value) => {
						this.workingRule.dataviewQuery = value;
					}));

			const infoDiv = containerEl.createDiv('dataview-info');
			infoDiv.createEl('p', {
				text: 'Note: The Dataview plugin must be installed for this rule type to work.',
				cls: 'setting-item-description',
			});
		}
	}

	private renderMultiConditionControls(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setName('Condition logic')
			.setDesc('Choose whether any condition or all conditions must be met.')
			.addDropdown(dropdown => dropdown
				.addOption('any', 'Any condition')
				.addOption('all', 'All conditions')
				.setValue(this.workingRule.multiConditionLogic || 'any')
				.onChange((value) => {
					this.workingRule.multiConditionLogic = value as 'any' | 'all';
				}));

		const conditionsContainer = containerEl.createDiv('virtual-footer-conditions-container');
		const conditions = this.workingRule.conditions ?? [];
		conditions.forEach((condition, index) => {
			this.renderSubConditionControls(condition, index, conditionsContainer);
		});

		new Setting(containerEl)
			.addButton(button => button
				.setButtonText('Add condition')
				.setCta()
				.onClick(() => {
					this.workingRule.conditions = this.workingRule.conditions || [];
					this.workingRule.conditions.push({ type: 'folder', path: '', recursive: true, negated: false });
					this.render();
				}));
	}

	private renderSubConditionControls(condition: SubCondition, index: number, containerEl: HTMLElement): void {
		const conditionDiv = containerEl.createDiv('virtual-footer-sub-condition-item');
		const setting = new Setting(conditionDiv)
			.addDropdown(dropdown => dropdown
				.addOption('is', 'is')
				.addOption('not', 'not')
				.setValue(condition.negated ? 'not' : 'is')
				.onChange((value: string) => {
					condition.negated = value === 'not';
				}))
			.addDropdown(dropdown => dropdown
				.addOption('folder', 'Folder')
				.addOption('tag', 'Tag')
				.addOption('property', 'Property')
				.setValue(condition.type)
				.onChange((value: string) => {
					condition.type = value as 'folder' | 'tag' | 'property';
					delete condition.path;
					delete condition.recursive;
					delete condition.tag;
					delete condition.includeSubtags;
					delete condition.propertyName;
					delete condition.propertyValue;
					this.render();
				}));

		if (condition.type === 'folder') {
			setting.addText(text => {
				text.setPlaceholder('Folder path')
					.setValue(condition.path || '')
					.onChange((value) => {
						condition.path = value;
					});
				new MultiSuggest(text.inputEl, this.options.providers.getAvailableFolderPaths(), (selected) => {
					condition.path = selected;
					text.setValue(selected);
				}, this.plugin.app);
			});
			setting.addToggle(toggle => toggle
				.setTooltip('Include subfolders')
				.setValue(condition.recursive ?? true)
				.onChange((value) => {
					condition.recursive = value;
				}));
		} else if (condition.type === 'tag') {
			setting.addText(text => {
				text.setPlaceholder('Tag value (no #)')
					.setValue(condition.tag || '')
					.onChange((value) => {
						condition.tag = value.startsWith('#') ? value.substring(1) : value;
					});
				new MultiSuggest(text.inputEl, this.options.providers.getAvailableTags(), (selected) => {
					const normalized = selected.startsWith('#') ? selected.substring(1) : selected;
					condition.tag = normalized;
					text.setValue(normalized);
				}, this.plugin.app);
			});
			setting.addToggle(toggle => toggle
				.setTooltip('Include subtags')
				.setValue(condition.includeSubtags ?? false)
				.onChange((value) => {
					condition.includeSubtags = value;
				}));
		} else if (condition.type === 'property') {
			setting.addText(text => {
				text.setPlaceholder('Property name')
					.setValue(condition.propertyName || '')
					.onChange((value) => {
						condition.propertyName = value;
					});
				new MultiSuggest(text.inputEl, this.options.providers.getAvailablePropertyNames(), (selected) => {
					condition.propertyName = selected;
					text.setValue(selected);
				}, this.plugin.app);
			});
			setting.addText(text => text
				.setPlaceholder('Property value (optional)')
				.setValue(condition.propertyValue || '')
				.onChange((value) => {
					condition.propertyValue = value;
				}));
		}

		setting.addButton(button => button
			.setIcon('trash')
			.setTooltip('Delete condition')
			.setDestructive()
			.onClick(() => {
				this.workingRule.conditions?.splice(index, 1);
				this.render();
			}));
	}

	private renderLocationSpecificControls(containerEl: HTMLElement): void {
		if (this.workingRule.renderLocation === RenderLocation.Sidebar) {
			new Setting(containerEl)
				.setName('Show in separate tab')
				.setDesc('If enabled, this content appears in its own sidebar tab.')
				.addToggle(toggle => toggle
					.setValue(this.workingRule.showInSeparateTab ?? false)
					.onChange((value) => {
						this.workingRule.showInSeparateTab = value;
						this.render();
					}));

			if (this.workingRule.showInSeparateTab) {
				new Setting(containerEl)
					.setName('Sidebar tab name')
					.setDesc('If empty, a default name is used.')
					.addText(text => text
						.setPlaceholder('e.g., Related notes')
						.setValue(this.workingRule.sidebarTabName || '')
						.onChange((value) => {
							this.workingRule.sidebarTabName = value;
						}));
			}
		}

		if (this.workingRule.renderLocation === RenderLocation.Header) {
			new Setting(containerEl)
				.setName('Render above properties')
				.setDesc('If enabled, header content renders above frontmatter properties.')
				.addToggle(toggle => toggle
					.setValue(this.workingRule.renderAboveProperties || false)
					.onChange((value) => {
						this.workingRule.renderAboveProperties = value;
					}));
		}

		if (this.workingRule.renderLocation === RenderLocation.SectionHeader) {
			new Setting(containerEl)
				.setName('Header text')
				.setDesc('The exact heading text to target, without leading # characters.')
				.addText(text => text
					.setPlaceholder('e.g., Tasks')
					.setValue(this.workingRule.sectionHeaderText || '')
					.onChange((value) => {
						this.workingRule.sectionHeaderText = value;
					}));

			new Setting(containerEl)
				.setName('Header type')
				.setDesc('Choose which heading level should be matched.')
				.addDropdown(dropdown => dropdown
					.addOption('h1', 'H1')
					.addOption('h2', 'H2')
					.addOption('h3', 'H3')
					.addOption('h4', 'H4')
					.addOption('h5', 'H5')
					.addOption('h6', 'H6')
					.setValue(this.workingRule.sectionHeaderLevel || 'h2')
					.onChange((value: string) => {
						this.workingRule.sectionHeaderLevel = value;
					}));

			new Setting(containerEl)
				.setName('Section placement')
				.setDesc('Choose whether content appears at the top or bottom of the section.')
				.addDropdown(dropdown => dropdown
					.addOption('top', 'Top of section')
					.addOption('bottom', 'Bottom of section')
					.setValue(this.workingRule.sectionHeaderPlacement || 'top')
					.onChange((value: string) => {
						this.workingRule.sectionHeaderPlacement = value as SectionHeaderPlacement;
					}));
		}

		if (this.workingRule.renderLocation === RenderLocation.Footer) {
			new Setting(containerEl)
				.setName('Render above backlinks')
				.setDesc('If enabled, footer content renders above embedded backlinks.')
				.addToggle(toggle => toggle
					.setValue(this.workingRule.renderAboveBacklinks || false)
					.onChange((value) => {
						this.workingRule.renderAboveBacklinks = value;
					}));
		}
	}
}

/**
 * Manages the settings tab UI for the VirtualFooter plugin.
 * Allows users to configure rules for dynamic content injection.
 */
class VirtualFooterSettingTab extends PluginSettingTab {
	// Caches for suggestion lists to improve performance
	private allFolderPathsCache: Set<string> | null = null;
	private allTagsCache: Set<string> | null = null;
	private allMarkdownFilePathsCache: Set<string> | null = null;
	private allPropertyNamesCache: Set<string> | null = null;
	constructor(app: App, private plugin: VirtualFooterPlugin) {
		super(app, plugin);
	}

	/**
	 * Lazily gets and caches all unique folder paths in the vault.
	 * Includes special paths "" (all files) and "/" (root).
	 * @returns A set of available folder paths.
	 */
	private getAvailableFolderPaths(): Set<string> {
		if (this.allFolderPathsCache) return this.allFolderPathsCache;

		const paths = new Set<string>(['/', '']); // Special paths
		this.app.vault.getAllLoadedFiles().forEach(file => {
			if (file.parent) { // Has a parent folder
				const parentPath = file.parent.isRoot() ? '/' : (file.parent.path.endsWith('/') ? file.parent.path : file.parent.path + '/');
				if (parentPath !== '/') paths.add(parentPath); // Add parent path, ensuring trailing slash
			}
			// If the file itself is a folder (Obsidian's TFolder)
			if ('children' in file && file.path !== '/') { // 'children' indicates a TFolder
				const folderPath = file.path.endsWith('/') ? file.path : file.path + '/';
				paths.add(folderPath); // Add folder path, ensuring trailing slash
			}
		});
		this.allFolderPathsCache = paths;
		return paths;
	}

	/**
	 * Lazily gets and caches all unique tags (without '#') present in Markdown files.
	 * @returns A set of available tags.
	 */
	private getAvailableTags(): Set<string> {
		if (this.allTagsCache) return this.allTagsCache;

		const collectedTags = new Set<string>();
		this.app.vault.getMarkdownFiles().forEach(file => {
			const fileCache = this.app.metadataCache.getFileCache(file);
			if (fileCache) {
				const tagsInFile = getAllTags(fileCache); // Returns tags with '#'
				tagsInFile?.forEach(tag => {
					collectedTags.add(tag.substring(1)); // Store without '#'
				});
			}
		});
		this.allTagsCache = collectedTags;
		return collectedTags;
	}

	/**
	 * Lazily gets and caches all Markdown file paths in the vault.
	 * @returns A set of available Markdown file paths.
	 */
	private getAvailableMarkdownFilePaths(): Set<string> {
		if (this.allMarkdownFilePathsCache) return this.allMarkdownFilePathsCache;

		const paths = new Set<string>();
		this.app.vault.getMarkdownFiles().forEach(file => {
			paths.add(file.path);
		});
		this.allMarkdownFilePathsCache = paths;
		return paths;
	}

	/**
	 * Lazily gets and caches all unique frontmatter property keys from Markdown files.
	 * @returns A set of available property names.
	 */
	private getAvailablePropertyNames(): Set<string> {
		if (this.allPropertyNamesCache) return this.allPropertyNamesCache;

		// @ts-expect-error - getFrontmatterPropertyKeys is an undocumented API, but widely used.
		const keys = this.app.metadataCache.getFrontmatterPropertyKeys?.() || [];
		this.allPropertyNamesCache = new Set(keys);
		return this.allPropertyNamesCache;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		await super.setControlValue(key, value);
		this.plugin.scheduleRefresh(true);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		this.clearSuggestionCaches();
		const rules = this.plugin.settings.rules ?? [];
		return [
			{
				name: 'Render in source mode',
				desc: 'If enabled, virtual content will be rendered in source mode. By default, content only appears in Live Preview and Reading modes.',
				control: { type: 'toggle', key: 'renderInSourceMode' },
			},
			{
				name: 'Refresh on focus change',
				desc: 'If enabled, virtual content rules are checked when the focused pane changes.',
				control: { type: 'toggle', key: 'refreshOnFileOpen' },
			},
			{
				name: 'Refresh on metadata change',
				desc: 'If enabled, virtual content will refresh when the current note\'s metadata changes.',
				control: { type: 'toggle', key: 'refreshOnMetadataChange' },
			},
			{
				name: 'Smart property links',
				desc: 'If enabled, property conditions that look like links match against the resolved file.',
				control: { type: 'toggle', key: 'smartPropertyLinks' },
			},
			{
				name: 'Embed rendering',
				desc: 'If enabled, virtual content will render inside embedded notes such as ![[Link]].',
				control: { type: 'toggle', key: 'enableEmbedRendering' },
			},
			{
				name: 'Canvas rendering',
				desc: 'If enabled, virtual content can be rendered inside Canvas note cards. Restart Obsidian after changing this setting.',
				control: { type: 'toggle', key: 'enableCanvasRendering' },
			},
			{
				type: 'list',
				heading: 'Rules',
				emptyState: 'No rules yet.',
				addItem: {
					name: 'Add rule',
					action: () => this.openNewRuleModal(),
				},
				onReorder: (oldIndex: number, newIndex: number) => {
					const rulesList = this.plugin.settings.rules;
					const [moved] = rulesList.splice(oldIndex, 1);
					rulesList.splice(newIndex, 0, moved);
					void this.plugin.saveSettings();
				},
				onDelete: (idx: number) => {
					this.plugin.settings.rules.splice(idx, 1);
					void this.plugin.saveSettings();
					void this.refreshSettingsUi();
				},
				items: rules.map((rule, index) => ({
					name: this.getRuleDisplayName(rule, index),
					desc: this.getRuleSummary(rule),
					searchable: false,
					render: (setting: Setting) => {
						setting.addButton(button => button
							.setButtonText('Edit')
							.setCta()
							.onClick(() => this.openEditRuleModal(index)));
						setting.addButton(button => button
							.setButtonText('Duplicate')
							.onClick(() => this.duplicateRule(index)));
					},
				})),
			},
			{
				type: 'group',
				heading: 'Developer',
				items: [
					{
						name: 'Debug embed/canvas rendering',
						desc: 'If enabled, logs embed/canvas path resolution details to the developer console for troubleshooting.',
						control: { type: 'toggle', key: 'debugEmbedCanvas' },
					},
				],
			},
		];
	}

	private clearSuggestionCaches(): void {
		this.allFolderPathsCache = null;
		this.allTagsCache = null;
		this.allMarkdownFilePathsCache = null;
		this.allPropertyNamesCache = null;
	}

	private refreshSettingsUi(): void {
		const updater = (this as unknown as { update?: () => void }).update;
		if (typeof updater === 'function') {
			updater.call(this);
		}
	}

	private createRuleTemplate(): Rule {
		const newRule = JSON.parse(JSON.stringify(DEFAULT_SETTINGS.rules[0]));
		this.plugin.normalizeRule(newRule);
		return newRule;
	}

	private openNewRuleModal(): void {
		const newRule = this.createRuleTemplate();
		this.openRuleModal('Add rule', newRule, async (rule) => {
			this.plugin.settings.rules.push(rule);
			await this.plugin.saveSettings();
			this.refreshSettingsUi();
		});
	}

	private openEditRuleModal(index: number): void {
		const rule = this.plugin.settings.rules[index];
		if (!rule) return;
		this.openRuleModal('Edit rule', rule, async (updatedRule) => {
			this.plugin.settings.rules[index] = updatedRule;
			await this.plugin.saveSettings();
			this.refreshSettingsUi();
		});
	}

	private openRuleModal(title: string, rule: Rule, onSave: (rule: Rule) => Promise<void>): void {
		const modal = new RuleEditorModal(this.app, this.plugin, rule, {
			title,
			onSave,
			providers: {
				getAvailableFolderPaths: () => this.getAvailableFolderPaths(),
				getAvailableTags: () => this.getAvailableTags(),
				getAvailableMarkdownFilePaths: () => this.getAvailableMarkdownFilePaths(),
				getAvailablePropertyNames: () => this.getAvailablePropertyNames(),
			},
		});
		modal.open();
	}

	private duplicateRule(index: number): void {
		const rule = this.plugin.settings.rules[index];
		if (!rule) return;
		const duplicate = JSON.parse(JSON.stringify(rule)) as Rule;
		if (duplicate.name) {
			duplicate.name = `${duplicate.name} copy`;
		}
		this.plugin.normalizeRule(duplicate);
		this.plugin.settings.rules.splice(index + 1, 0, duplicate);
		void this.plugin.saveSettings().then(() => this.refreshSettingsUi()).catch(() => undefined);
	}

	private async moveRule(fromIndex: number, toIndex: number): Promise<void> {
		const rules = this.plugin.settings.rules;
		if (toIndex < 0 || toIndex >= rules.length) return;
		const [moved] = rules.splice(fromIndex, 1);
		rules.splice(toIndex, 0, moved);
		await this.plugin.saveSettings();
		this.refreshSettingsUi();
	}

	private async deleteRule(index: number): Promise<void> {
		this.plugin.settings.rules.splice(index, 1);
		await this.plugin.saveSettings();
		this.refreshSettingsUi();
	}

	private getRuleDisplayName(rule: Rule, index: number): string {
		const name = rule.name?.trim();
		return name ? name : `Rule ${index + 1}`;
	}

	private getRuleSummary(rule: Rule): string {
		const parts: string[] = [];
		if (rule.enabled === false) parts.push('Disabled');
		parts.push(this.getRuleTypeSummary(rule));
		parts.push(this.getRuleContentSummary(rule));
		parts.push(this.getRuleLocationSummary(rule));
		return parts.filter(Boolean).join(' | ');
	}

	private getRuleTypeSummary(rule: Rule): string {
		switch (rule.type) {
			case RuleType.Folder: {
				const path = rule.path?.trim() || 'all files';
				const condition = rule.negated ? 'not in' : 'in';
				const recursive = rule.path === '' ? '' : (rule.recursive ? ' (recursive)' : '');
				return `Folder ${condition} ${path}${recursive}`;
			}
			case RuleType.Tag: {
				const tag = rule.tag?.trim() || 'tag';
				const condition = rule.negated ? 'not tagged' : 'tagged';
				const subtags = rule.includeSubtags ? ' (include subtags)' : '';
				return `Tag ${condition} #${tag}${subtags}`;
			}
			case RuleType.Property: {
				const name = rule.propertyName?.trim() || 'property';
				const condition = rule.negated ? 'not' : 'has';
				const value = rule.propertyValue?.trim() ? ` = ${rule.propertyValue.trim()}` : '';
				return `Property ${condition} ${name}${value}`;
			}
			case RuleType.Multi: {
				const logic = rule.multiConditionLogic === 'all' ? 'all' : 'any';
				const count = rule.conditions?.length ?? 0;
				return `Multi (${logic}, ${count} condition${count === 1 ? '' : 's'})`;
			}
			case RuleType.Dataview: {
				return 'Dataview query';
			}
			default:
				return 'Rule';
		}
	}

	private getRuleContentSummary(rule: Rule): string {
		if (rule.contentSource === ContentSource.File) {
			return rule.footerFilePath?.trim() ? `File: ${rule.footerFilePath.trim()}` : 'File content';
		}
		return 'Text content';
	}

	private getRuleLocationSummary(rule: Rule): string {
		switch (rule.renderLocation) {
			case RenderLocation.Header:
				return 'Header';
			case RenderLocation.Footer:
				return 'Footer';
			case RenderLocation.Sidebar:
				return rule.showInSeparateTab ? 'Sidebar (separate tab)' : 'Sidebar';
			case RenderLocation.SectionHeader:
				return 'Section header';
			default:
				return 'Location';
		}
	}
}
