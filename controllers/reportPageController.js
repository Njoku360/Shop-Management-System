const reportService = require('../services/reportService');

exports.page = async (req, res, next) => {
  try {
    const { range, from, to } = req.query;
    const period = reportService.rangeFor({ range, from, to });

    // Warn if a custom range was asked for but could not be used
    const rangeError =
    range === 'custom' && period.key !== 'custom'
    ? 'That date range is not valid (use real dates, end after start, max 366 days). Showing today instead.'
    : null;

    const summary = await reportService.getSummary({
      shopId: req.user.shop,
      from: period.from,
      to: period.to,
    });

    // Last day shown, for the date boxes (to is not included, so go back one day)
    const lastDay = new Date(period.to.getTime() - 24 * 60 * 60 * 1000);
    const fmt = (d) => new Date(d.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);

    res.render('reports', {
      title: 'Reports',
      period,
      summary,
      fromValue: fmt(period.from),
      toValue: fmt(lastDay),
      rangeError
    });
  } catch (err) {
    next(err);
  }
};