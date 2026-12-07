import { defaultMarkdownParser } from '../vendor/editor.js';
import { safeUrl, opensInBrowser } from './domain.js';
import { escape } from './html.js';

export { escape } from './html.js';

export function markdown(source, exhibitId = '') {
    function render(node) {
        let content = '';
        node.forEach(child => { content += render(child); });
        if (node.isText) content = escape(node.text);
        for (const mark of node.marks) {
            if (mark.type.name === 'strong') content = `<strong>${content}</strong>`;
            if (mark.type.name === 'em') content = `<em>${content}</em>`;
            if (mark.type.name === 'code') content = `<code>${content}</code>`;
            if (mark.type.name === 'link' && safeUrl(mark.attrs.href)) content = `<a href="${escape(mark.attrs.href)}" ${opensInBrowser(mark.attrs.href) ? 'target="_blank"' : ''} rel="noopener noreferrer">${content}</a>`;
        }
        const tags = { paragraph: 'p', blockquote: 'blockquote', bullet_list: 'ul', list_item: 'li' };
        if (tags[node.type.name]) return `<${tags[node.type.name]}>${content}</${tags[node.type.name]}>`;
        if (node.type.name === 'heading') return `<h${node.attrs.level}>${content}</h${node.attrs.level}>`;
        if (node.type.name === 'ordered_list') return `<ol start="${Number(node.attrs.order)}">${content}</ol>`;
        if (node.type.name === 'hard_break') return '<br>';
        if (node.type.name === 'horizontal_rule') return '<hr>';
        if (node.type.name === 'code_block') return `<pre><code>${content}</code></pre>`;
        if (node.type.name === 'image') {
            const match = /^\.\.\/Photos\/([^/?#]+)$/i.exec(node.attrs.src || '');
            if (!match || !exhibitId) return escape(node.attrs.alt || '');
            let name;
            try { name = decodeURIComponent(match[1]); }
            catch { return escape(node.attrs.alt || ''); }
            if (name.includes('/') || name.includes('\\') || name.includes('..')) return escape(node.attrs.alt || '');
            const url = `api.php?action=photo&exhibitId=${encodeURIComponent(exhibitId)}&file=${encodeURIComponent(name)}`;
            return `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer"><img class="note-image" src="${escape(url)}" alt="${escape(node.attrs.alt || '')}" loading="lazy"></a>`;
        }
        return content;
    }
    return render(defaultMarkdownParser.parse(String(source)));
}

export function markdownLinkUrls(source) {
    const urls = new Set();
    defaultMarkdownParser.parse(String(source)).descendants(node => {
        for (const mark of node.marks) if (mark.type.name === 'link') urls.add(mark.attrs.href);
    });
    return [...urls];
}
