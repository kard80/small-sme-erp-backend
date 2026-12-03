import { Router } from 'express';
import { Types } from 'mongoose';
import { parseObjectIdParam, sendZodError } from '../../shared/http';
import { combinedPurchaseListSchema, createDeliveryNoteSchema, customReceiptSchema, orderInputSchema, orderListQuerySchema, orderUpdateSchema } from './schemas';
import { orderService } from './service';
import { Pagination } from '../../shared/pagination';
import { ComparableFilter } from '../../shared/filters';
import moment from '../../shared/moment';
import { ListOrdersProps } from './types';

export const createOrderRouter = () => {
  const router = Router();

  router.post('/', async (req, res) => {
    const input = orderInputSchema.safeParse(req.body);
    if (!input.success) {
      return sendZodError(res, input.error);
    }

    return res.status(201).json(await orderService.createOrder(input.data));
  });

  router.get('/', async (req, res) => {
    const parsed = orderListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return sendZodError(res, parsed.error);
    }

    const { page, pageSize, customerName, materialCategory, deliveryDateStart, deliveryDateEnd, status } = parsed.data;
    const pagination = new Pagination(page, pageSize);
    const where: NonNullable<ListOrdersProps['where']> = {};
    if (customerName) {
      const literalName = customerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      where.customerBillName = new ComparableFilter({ $eq: new RegExp(literalName, 'i') });
    }
    if (materialCategory) {
      where.materialCategory = new ComparableFilter({ $eq: materialCategory });
    }
    if (deliveryDateStart || deliveryDateEnd) {
      where.deliveryDate = new ComparableFilter({
        ...(deliveryDateStart && { $gte: moment(deliveryDateStart, 'YYYY-MM-DD').startOf('day').toDate() }),
        ...(deliveryDateEnd && { $lte: moment(deliveryDateEnd, 'YYYY-MM-DD').endOf('day').toDate() })
      });
    }
    if (status === 'cancelled') {
      where.cancelledAt = new ComparableFilter({ $ne: null });
    } else if (status) {
      where.cancelledAt = new ComparableFilter({ $eq: null });
      where.completedAt = new ComparableFilter(status === 'completed' ? { $ne: null } : { $eq: null });
    }
    return res.json(
      await orderService.listOrders({
        pagination,
        where
      })
    );
  });

  router.get('/summary', async (req, res) => {
    const { startDate, endDate } = req.query as Record<string, string | undefined>;
    return res.json(await orderService.getSummary(startDate, endDate));
  });

  router.post('/purchase-lists/suppliers', async (req, res) => {
    const input = combinedPurchaseListSchema.safeParse(req.body);
    if (!input.success) {
      return sendZodError(res, input.error);
    }

    return res.json(await orderService.listCombinedPurchaseListSuppliers(input.data.orderIds));
  });

  router.post('/purchase-lists/combined', async (req, res) => {
    const input = combinedPurchaseListSchema.safeParse(req.body);
    if (!input.success) {
      return sendZodError(res, input.error);
    }

    const pdf = await orderService.getCombinedPurchaseListPdf(input.data.orderIds, input.data.supplierIds);
    return res.status(200).type('application/pdf').send(Buffer.from(pdf));
  });

  router.post('/custom-receipt', async (req, res) => {
    const input = customReceiptSchema.safeParse(req.body);
    if (!input.success) {
      return sendZodError(res, input.error);
    }

    const pdf = await orderService.renderCustomReceipt(input.data);
    return res.status(200).type('application/pdf').send(Buffer.from(pdf));
  });

  router.get('/:orderId/delivery-note', async (req, res) => {
    const orderId = req.params.orderId;
    if (typeof orderId !== 'string' || !Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ error: 'รหัสคำสั่งซื้อไม่ถูกต้อง' });
    }

    return res.json(await orderService.getDeliveryNoteDownloadUrl(orderId));
  });

  router.get('/:orderId/purchase-list', async (req, res) => {
    const orderId = req.params.orderId;
    if (typeof orderId !== 'string' || !Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ error: 'รหัสคำสั่งซื้อไม่ถูกต้อง' });
    }

    const pdf = await orderService.getPurchaseListPdf(orderId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="purchase-list-${orderId}.pdf"`);
    return res.send(pdf);
  });

  router.post('/:orderId/delivery-note', async (req, res) => {
    const orderId = req.params.orderId;
    if (typeof orderId !== 'string' || !Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ error: 'รหัสคำสั่งซื้อไม่ถูกต้อง' });
    }

    const body = createDeliveryNoteSchema.safeParse(req.body ?? {});
    if (!body.success) {
      return sendZodError(res, body.error);
    }

    const order = await orderService.createDeliveryNote(orderId, body.data.deliveryNote);
    if (!order) {
      return res.status(404).json({ error: 'ไม่พบคำสั่งซื้อ' });
    }

    return res.status(201).json(order);
  });

  router.get('/:orderId', async (req, res) => {
    const orderId = req.params.orderId;
    if (typeof orderId !== 'string' || !Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ error: 'รหัสคำสั่งซื้อไม่ถูกต้อง' });
    }

    const order = await orderService.getOrderWithItems(orderId);
    if (!order) {
      return res.status(404).json({ error: 'ไม่พบคำสั่งซื้อ' });
    }

    return res.json(order);
  });

  router.patch('/:id', async (req, res) => {
    const id = parseObjectIdParam(req, res, 'คำสั่งซื้อ');
    const input = orderUpdateSchema.safeParse(req.body);
    if (id === undefined) {
      return;
    }
    if (!input.success) {
      return sendZodError(res, input.error);
    }

    const order = await orderService.updateOrder(id, input.data);
    if (!order) {
      return res.status(404).json({ error: 'ไม่พบคำสั่งซื้อ' });
    }

    return res.json(order);
  });

  router.delete('/:id', async (req, res) => {
    const id = parseObjectIdParam(req, res, 'คำสั่งซื้อ');
    if (id === undefined) {
      return;
    }

    const removed = await orderService.removeOrder(id);
    if (!removed) {
      return res.status(404).json({ error: 'ไม่พบคำสั่งซื้อ' });
    }

    return res.status(204).send();
  });

  return router;
};
