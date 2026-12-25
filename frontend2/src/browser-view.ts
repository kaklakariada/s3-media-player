/** The view of one folder: top bar, breadcrumb and file list. */
import config from './config';
import { el } from './dom';
import { S3Item } from './s3';

export interface BrowserState {
    prefix: string;
    items: S3Item[];
    loading: boolean;
    /** Why the folder could not be listed. */
    error: string | null;
}

export interface BrowserViewOptions {
    /** The track whose row is highlighted. */
    playingKey: string | null;
    onNavigate: (prefix: string) => void;
    /** Called for audio files only. */
    onPlay: (item: S3Item) => void;
    onSignOut: () => void;
}

export function renderBrowser(container: HTMLElement, state: BrowserState, options: BrowserViewOptions): void {
    const topBar = el('div', { class: 'top-bar' });
    topBar.appendChild(el('span', { class: 'app-title' }, ['S3 Media Player']));

    const signOutBtn = el('button', { class: 'sign-out-btn' }, ['Sign out']);
    signOutBtn.addEventListener('click', () => options.onSignOut());
    topBar.appendChild(signOutBtn);

    const breadcrumb = buildBreadcrumb(state.prefix, options);

    let content: Node;
    if (state.loading) {
        content = el('p', { class: 'status' }, ['Loading…']);
    } else if (state.error) {
        content = buildListingError(state.prefix, state.error, options);
    } else {
        content = buildFileList(state.items, options);
    }

    container.replaceChildren(topBar, breadcrumb, content);
}

/** Moves the highlight in the file list, without rebuilding it. */
export function highlightPlayingRow(container: HTMLElement, playingKey: string | null): void {
    for (const row of container.querySelectorAll<HTMLElement>('.file-list li[data-key]')) {
        markPlaying(row, row.dataset.key === playingKey);
    }
}

function buildListingError(prefix: string, message: string, options: BrowserViewOptions): HTMLElement {
    const retryBtn = el('button', { type: 'button', class: 'retry-btn' }, ['Retry']);
    retryBtn.addEventListener('click', () => options.onNavigate(prefix));
    return el('div', { class: 'listing-error', role: 'alert' }, [el('p', { class: 'error' }, [message]), retryBtn]);
}

function buildBreadcrumb(prefix: string, options: BrowserViewOptions): HTMLElement {
    const nav = el('nav', { class: 'breadcrumb' });
    const parts: { label: string; prefix: string }[] = [
        { label: config.mediaBucket, prefix: '' },
    ];

    if (prefix) {
        let acc = '';
        for (const segment of prefix.split('/').filter(Boolean)) {
            acc += segment + '/';
            parts.push({ label: segment, prefix: acc });
        }
    }

    parts.forEach((part, i) => {
        if (i > 0) nav.appendChild(el('span', { class: 'sep' }, [' / ']));

        const isCurrent = i === parts.length - 1;
        const link = el('a', isCurrent ? { href: '#', class: 'current' } : { href: '#' }, [part.label]);
        link.addEventListener('click', (e) => {
            e.preventDefault();
            options.onNavigate(part.prefix);
        });
        nav.appendChild(link);
    });

    return nav;
}

function buildFileList(items: S3Item[], options: BrowserViewOptions): HTMLElement {
    const ul = el('ul', { class: 'file-list' });

    if (items.length === 0) {
        ul.appendChild(el('li', { class: 'empty' }, ['No items found.']));
        return ul;
    }

    ul.append(...items.map((item) => buildRow(item, options)));
    return ul;
}

function buildRow(item: S3Item, options: BrowserViewOptions): HTMLLIElement {
    const { icon, className } = rowAppearance(item);
    const li = el('li', { class: className, 'data-key': item.key });
    // A button makes the row reachable and usable by keyboard. Files that cannot be played are disabled.
    const button = el('button', { type: 'button', class: 'row-btn' }, [
        el('span', { class: 'icon', 'aria-hidden': 'true' }, [icon]),
        el('span', { class: 'name' }, [item.name]),
    ]);
    li.appendChild(button);
    markPlaying(li, options.playingKey === item.key);

    if (item.isFolder) {
        button.addEventListener('click', () => options.onNavigate(item.key));
    } else if (item.isAudio) {
        button.addEventListener('click', () => options.onPlay(item));
    } else {
        button.disabled = true;
    }

    return li;
}

/** Icon and CSS class of a row in the file list. */
function rowAppearance(item: S3Item): { icon: string; className: string } {
    if (item.isFolder) return { icon: '📁', className: 'folder' };
    if (item.isAudio) return { icon: '🎵', className: 'file' };
    return { icon: '📄', className: 'file other' };
}

/** Highlights the row of the current track, also for screen readers. */
function markPlaying(row: HTMLElement, playing: boolean): void {
    row.classList.toggle('playing', playing);
    if (playing) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
}
