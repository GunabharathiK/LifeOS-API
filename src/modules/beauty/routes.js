import { Router } from 'express';
import { crudRouter } from '../../shared/crud.js';
import { productSchema } from './schemas.js';
import { products } from './service.js';

export const router = Router();
router.use('/products', crudRouter(products, productSchema));
