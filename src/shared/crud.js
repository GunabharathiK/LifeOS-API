import { Router } from 'express';
import { notFound } from './errors.js';
import { contains, idParams, parsePatch, validate, searchQuery } from './validation.js';

/**
 * Standard owner-scoped CRUD.
 * hooks: check(doc, ctx) validates the merged document; afterSave(doc, ctx) and afterDelete(doc, ctx) sync other modules.
 */
export function createCrudService(Model, { label, check, afterSave, afterDelete, sort = { createdAt: -1 }, searchFields = [] } = {}) {
  const get = async (userId, id) => {
    const doc = await Model.findOne({ _id: id, userId });
    if (!doc) throw notFound(label);
    return doc;
  };
  return {
    get,
    list(userId, { q, ...filter } = {}) {
      const where = { ...filter, userId };
      if (q && searchFields.length) where.$or = searchFields.map((f) => ({ [f]: contains(q) }));
      return Model.find(where).sort(sort).limit(1000);
    },
    async create(userId, data) {
      const doc = new Model({ ...data, userId });
      await check?.(doc, { userId, isNew: true });
      await doc.save();
      await afterSave?.(doc, { userId, isNew: true });
      return doc;
    },
    async update(userId, id, patch) {
      const doc = await get(userId, id);
      const before = doc.toObject();
      doc.set(patch);
      await check?.(doc, { userId, isNew: false, before });
      await doc.save();
      await afterSave?.(doc, { userId, isNew: false, before });
      return doc;
    },
    async remove(userId, id) {
      const doc = await get(userId, id);
      await doc.deleteOne();
      await afterDelete?.(doc, { userId });
    },
  };
}

export function crudRouter(service, schema, { query = searchQuery, router = Router() } = {}) {
  router.get('/', validate({ query }), async (req, res) => res.json(await service.list(req.user.id, req.valid.query)));
  router.post('/', validate({ body: schema }), async (req, res) => res.status(201).json(await service.create(req.user.id, req.valid.body)));
  router.get('/:id', validate({ params: idParams }), async (req, res) => res.json(await service.get(req.user.id, req.valid.params.id)));
  router.patch('/:id', validate({ params: idParams }), async (req, res) =>
    res.json(await service.update(req.user.id, req.valid.params.id, parsePatch(schema, req.body))));
  router.delete('/:id', validate({ params: idParams }), async (req, res) => {
    await service.remove(req.user.id, req.valid.params.id);
    res.status(204).end();
  });
  return router;
}
