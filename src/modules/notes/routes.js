import { crudRouter } from '../../shared/crud.js';
import { listQuery, noteSchema } from './schemas.js';
import { notes } from './service.js';

export const router = crudRouter(notes, noteSchema, { query: listQuery });
