import { createCrudService } from '../../shared/crud.js';
import { Note } from './model.js';

export const notes = createCrudService(Note, { label: 'Note', sort: { updatedAt: -1 }, searchFields: ['title', 'body', 'topic'] });
export const search = async (user, q) => (await notes.list(user.id, { q, kind: 'question' }).limit(5)).map((n) => ({ title: n.title, subtitle: n.topic || 'Question', link: `/career/questions?q=${encodeURIComponent(n.title.slice(0, 60))}` }));
