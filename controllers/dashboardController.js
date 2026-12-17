const dashboardService = require('../services/dashboardService');

exports.page = async (req, res, next) => {
  try {
    const data = await dashboardService.getDashboard(req.user.shop);
    res.render('dashboard', { title: 'Dashboard', ...data });
  } catch (err) {
    next(err);
  }
};