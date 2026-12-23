import { initI18n, t } from './i18n.js?v=ink261223d';
import { formatUsd } from './money.js?v=ink261223d';
import { wireCheckout, TIERS } from './checkout.js?v=ink261223d';

const lang = await initI18n();
document.getElementById('pro-price').textContent = formatUsd('9.99', lang);
document.getElementById('monthly').textContent = formatUsd('9.99', lang);
document.title = t('foot_pricing')+' · '+t('path_price', { price: formatUsd(TIERS.small, lang) })+' | Albums.ink';
document.querySelectorAll('[data-i18n]').forEach(n => {
  n.textContent = t(n.dataset.i18n, { price: formatUsd(TIERS.small, lang) });
});
wireCheckout(['pro-cta'], 'create-subscription');
