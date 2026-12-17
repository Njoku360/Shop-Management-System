const User = require('../models/User');

const MIN_PASSWORD = 8;

function requireOwner(req, res) {
  if (req.user.role === 'owner') return true;
  res.status(403).render('forbidden', {
    title: 'Not allowed',
    user: req.user,
    message: 'Only the owner can change passwords. Ask the owner to reset yours.',
  });
  return false;
}

exports.page = async (req, res, next) => {
  if (!requireOwner(req, res)) return;
  try {
    const user = await User.findById(req.user._id).select('+password').lean();
    const needsCurrent = !!(user && user.password) && !req.session.viaGoogle;
    res.render('change-password', {
      title: 'Change password',
      needsCurrent,
      googleEmail: user && user.email,
      googleLinked: !!(user && user.googleId),
      googleEnabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    });
  } catch (err) {
    next(err);
  }
};

exports.change = async (req, res, next) => {
  if (!requireOwner(req, res)) return;
  try {
    const { current, password, confirm } = req.body;

    const user = await User.findById(req.user._id).select('+password');
    if (!user) {
      req.flash('error', 'Your account could not be found. Please sign in again.');
      return res.redirect('/login');
    }
    const needsCurrent = !!user.password && !req.session.viaGoogle;

    if (needsCurrent) {
      const ok = await user.comparePassword(String(current || ''));
      if (!ok) {
        req.flash('error', 'Current password is not correct.');
        return res.redirect('/account/password');
      }
    }

    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
      req.flash('error', `New password must be at least ${MIN_PASSWORD} characters.`);
      return res.redirect('/account/password');
    }
    if (password !== confirm) {
      req.flash('error', 'The two passwords do not match.');
      return res.redirect('/account/password');
    }

    user.password = String(password);
    await user.save();
    delete req.session.viaGoogle;

    req.flash('success', 'Password changed.');
    res.redirect('/account/password');
  } catch (err) {
    next(err);
  }
};