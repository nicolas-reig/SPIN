export function utf8Length(value) {
    return new TextEncoder().encode(value).length;
}

// Exhibit folders, shortcut files and signed post filenames must all be portable.
export function filenameError(name) {
    if (/[<>:"/\\|?*\x00-\x1f\x7f]/.test(name)) return 'filenameCharacters';
    if (name.startsWith('.') || name.endsWith('.')) return 'filenameDot';
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) return 'filenameReserved';
    return null;
}
