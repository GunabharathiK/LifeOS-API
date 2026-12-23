import { crudRouter } from '../../shared/crud.js';
import { categorySchema, listQuery } from './schemas.js';
import * as service from './service.js';

export const router = crudRouter(service, categorySchema, { query: listQuery });
