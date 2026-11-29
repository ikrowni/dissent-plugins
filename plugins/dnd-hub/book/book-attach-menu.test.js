// The library's "Use in a campaign…" menu (book-screens.js attachMenu). Friend report 2026-11-29: after attaching a
// book to his only campaign, the menu stayed with nothing in it, and read as "my campaign is missing".
import { describe, it, expect } from 'vitest';
import { attachMenu } from './book-screens.js';

const book = { id: 'bk1', fileId: 'f1' };
describe('attachMenu', () => {
  it('lists campaigns that do not have the book yet', () => {
    const html = attachMenu(book, [{ id: 'c1', name: 'One', books: [] }, { id: 'c2', name: 'Two', books: [{ id: 'bk1' }] }]);
    expect(html).toContain('value="c1"');
    expect(html).not.toContain('value="c2"');
  });
  it('draws no menu when every campaign already has the book', () => {
    expect(attachMenu(book, [{ id: 'c1', name: 'One', books: [{ id: 'bk1' }] }])).toBe('');
  });
  it('draws no menu with no campaigns', () => { expect(attachMenu(book, [])).toBe(''); });
  it('tells campaigns apart by id, not by name', () => {
    const html = attachMenu(book, [{ id: 'c1', name: 'Same', books: [{ id: 'bk1' }] }, { id: 'c2', name: 'Same' }]);
    expect(html).toContain('value="c2"');
  });
});
