import { describe, expect, it } from 'vitest';
import { el, errorMessage } from './dom';

describe('el', () => {
    it('creates an element with attributes, text and child nodes', () => {
        const child = el('em', {}, ['b']);

        const node = el('p', { class: 'note', 'data-x': '1' }, ['a', child, 'c']);

        expect(node.tagName).toBe('P');
        expect(node.getAttribute('class')).toBe('note');
        expect(node.getAttribute('data-x')).toBe('1');
        expect(node.innerHTML).toBe('a<em>b</em>c');
    });

    it('shows text as text, never as markup', () => {
        const node = el('span', {}, ['<img src=x onerror=alert(1)>']);

        expect(node.querySelector('img')).toBeNull();
        expect(node.textContent).toBe('<img src=x onerror=alert(1)>');
    });

    it('sets an empty attribute, e.g. required', () => {
        expect(el('input', { required: '' }).required).toBe(true);
    });
});

describe('errorMessage', () => {
    it('returns the message of an error', () => {
        expect(errorMessage(new Error('Broken'))).toBe('Broken');
    });

    it('falls back to the text of the value when there is no message', () => {
        expect(errorMessage(new Error(''))).toBe('Error');
        expect(errorMessage('plain text')).toBe('plain text');
        expect(errorMessage(undefined)).toBe('undefined');
    });
});
