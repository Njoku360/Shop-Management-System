const stockHistoryService = require('../services/stockHistoryService');

exports.page = async (req, res, next) => {
  try {
    const data = await stockHistoryService.getHistory({
      shopId: req.user.shop,
      productId: req.params.id,
      page: req.query.page,
      type: req.query.type,
      from: req.query.from,
      to: req.query.to,
    });

    if (!data) {
      req.flash('error', 'Product not found.');
      return res.redirect('/owner/stock');
    }
    if (data.error) {
      req.flash('error', data.error);
      return res.redirect(`/owner/stock/${req.params.id}/history`);
    }

    res.render('stock-history', { title: `${data.product.name} history`, ...data });
  } catch (err) {
    next(err);
  }
};