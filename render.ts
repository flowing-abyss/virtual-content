import { App, Component, MarkdownRenderer } from 'obsidian';

export interface Destination {
	parent: HTMLElement;
	before?: Node | null;
}

export interface Group {
	key: string;
	text: string;
	section?: boolean;
	watchAnchor?: boolean;
	onMove?: () => void;
	create: (doc: Document) => HTMLElement;
	destination: () => Destination | null;
}

interface MountedGroup {
	order: number;
	group: Group;
	component: Component;
	element?: HTMLElement;
}

/**
 * One owner per rendering context. A rule lookup may be superseded without
 * invalidating a MarkdownRenderer already working on an unchanged group.
 */
export class RenderHost extends Component {
	private elements = new WeakMap<Node, MountedGroup>();
	private groups = new Map<string, MountedGroup>();
	private observer = new MutationObserver(records => {
		// Widgets frequently update their own descendants. Only the surrounding
		// note can change our destinations.
		if (!records.some(record => !this.insideGroup(record.target))) return;
		for (const entry of this.groups.values()) {
			if (!entry.element || !this.container.contains(entry.element) || entry.group.section || entry.group.watchAnchor) {
				void this.place(entry);
			}
		}
	});
	private observingSections: boolean | undefined = undefined;
	private disposed = false;
	request = 0;

	constructor(
		private app: App,
		private container: HTMLElement,
		readonly path: string,
		private current: () => boolean,
		private bind: (el: HTMLElement, path: string, component: Component) => void,
	) {
		super();
	}

	onunload(): void {
		this.disposed = true;
		this.observer.disconnect();
		this.groups.clear();
	}

	private insideGroup(node: Node): boolean {
		for (const entry of this.groups.values()) {
			if (entry.element?.contains(node)) return true;
		}
		return false;
	}

	async update(groups: Group[]): Promise<void> {
		const next = new Map(groups.map(group => [group.key, group]));
		for (const [key, entry] of this.groups) {
			if (next.get(key)?.text !== entry.group.text) {
				this.groups.delete(key);
				this.removeChild(entry.component);
			}
		}

		const sections = groups.some(group => group.section);
		if (!groups.length) {
			this.observer.disconnect();
			this.observingSections = undefined;
		} else if (this.observingSections !== sections) {
			this.observingSections = sections;
			this.observer.observe(this.container, {
				childList: true, subtree: true,
				...(sections ? { attributeFilter: ['class', 'aria-expanded'], characterData: true } : {}),
			});
		}

		const ordered = groups.map((group, order) => {
			let entry = this.groups.get(group.key);
			if (!entry) {
				entry = { group, order, component: this.addChild(new Component()) };
				this.groups.set(group.key, entry);
			} else {
				// Same markdown, possibly a different destination or view mode.
				entry.group = group;
				entry.order = order;
			}
			return entry;
		});
		await Promise.all(ordered.map(entry => this.place(entry)));
	}

	private valid(entry: MountedGroup): boolean {
		return !this.disposed && this.groups.get(entry.group.key) === entry && this.current();
	}

	// Multiple groups may share an anchor. Requiring each one to be the
	// immediate sibling would make the observer move them indefinitely.
	private insertionPoint(target: Destination, entry: MountedGroup): Node | null {
		let before = target.before ?? null;
		while (before && this.elements.has(before)) before = before.nextSibling;
		let previous = before ? before.previousSibling : target.parent.lastChild;
		while (previous) {
			const sibling = this.elements.get(previous);
			if (!sibling || sibling.order <= entry.order) break;
			before = previous;
			previous = previous.previousSibling;
		}
		return before;
	}

	private async place(entry: MountedGroup): Promise<void> {
		if (!this.valid(entry)) return;
		const target = entry.group.destination();
		if (!target) {
			entry.element?.remove();
			return;
		}
		const element = entry.element ?? entry.group.create(target.parent.ownerDocument);
		const before = this.insertionPoint(target, entry);
		if (element.parentElement !== target.parent || (target.before && element.nextSibling !== before)) {
			target.parent.insertBefore(element, before);
			entry.group.onMove?.();
		}
		if (entry.element) return;
		entry.element = element;
		this.elements.set(element, entry);
		entry.component.register(() => {
			this.elements.delete(element);
			element.remove();
		});
		await this.render(entry, element);
	}

	private async render(entry: MountedGroup, element: HTMLElement, retry = false): Promise<void> {
		const attempt = entry.component.addChild(new Component());
		try {
			await MarkdownRenderer.render(this.app, entry.group.text, element, this.path, attempt);
			if (this.valid(entry)) this.bind(element, this.path, attempt);
		} catch (error) {
			if (!this.valid(entry)) return;
			entry.component.removeChild(attempt);
			console.error('VirtualContent: Failed to render content', error);
			if (!retry) {
				const timer = window.setTimeout(() => {
					if (!this.valid(entry)) return;
					element.empty();
					void this.render(entry, element, true);
				}, 2000);
				entry.component.register(() => window.clearTimeout(timer));
			} else {
				// Retry only on the next explicit refresh, never in a mutation loop.
				this.groups.delete(entry.group.key);
				this.removeChild(entry.component);
			}
		}
	}
}
