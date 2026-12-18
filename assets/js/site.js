/* =====================================================================
   Wooden Brothers — scripts communs
   - en-tête (menu mobile, ombre au défilement)
   - apparition des blocs au défilement
   - catalogue : chargement de /data/products.json, cartes produit,
     aperçu rapide (modale) partagé par toutes les pages
   - accueil : collections, sélection, articles à la une
   ===================================================================== */
(function () {
  'use strict';

  var WB = (window.WB = window.WB || {});
  var DATA_URL = '/data/products.json';
  var ETSY_SHOP_URL = 'https://www.etsy.com/fr/shop/WoodenBrothersArt';

  /* ---------- utilitaires ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  WB.$ = $; WB.$$ = $$; WB.esc = esc;

  /* Change la taille d'une image Etsy : il_794xN. -> il_600x600. etc. */
  var LOCAL_WIDTH = { '75x75': 400, '170x135': 400, '300x300': 400, '340x270': 400, '570xN': 800, '600x600': 800, '794xN': 800, '800x800': 800, '1140xN': 1200, '1588xN': 1200, 'fullxfull': 1200 };
  WB.imgSize = function (url, size) {
    url = String(url || '');
    var local = /^(\/img\/creations\/.+)-(\d+)\.webp$/.exec(url);
    if (local) return local[1] + '-' + (LOCAL_WIDTH[size] || 800) + '.webp';
    return url.replace(/il_[0-9a-zA-Z]+x[0-9a-zA-Z]+\./, 'il_' + size + '.');
  };
  var ETSY_RE = /^https:\/\/([a-z0-9-]+\.)*etsy\.com\//i;
  WB.etsyUrl = function (p) {
    if (p.share_url && ETSY_RE.test(p.share_url)) return p.share_url;
    if (p.url && ETSY_RE.test(p.url)) return p.url;
    return ETSY_SHOP_URL;
  };
  WB.price = function (n, cur) {
    if (n == null || isNaN(n)) return '';
    try { return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: cur || 'EUR' }).format(n); }
    catch (e) { return String(n).replace('.', ',') + ' €'; }
  };
  WB.plural = function (n, one, many) { return n + ' ' + (n > 1 ? many : one); };

  var ICON_EXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  var ICON_PREV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';
  var ICON_NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
  var ICON_RINGS = '<svg class="wood-tag__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="5.8"/><circle cx="12" cy="12" r="2.2"/></svg>';
  WB.ICON_EXT = ICON_EXT;
  WB.ICON_RINGS = ICON_RINGS;

  /* ---------- en-tête ---------- */
  function initHeader() {
    var header = $('.site-header');
    var toggle = $('.nav-toggle');
    var nav = $('#nav');
    if (header) {
      /* Sur mobile, l'en-tête (et la barre de filtres) se rabat en descendant et revient en remontant */
      var lastY = window.scrollY, ticking = false;
      var mobile = window.matchMedia('(max-width: 960px)');
      var onScroll = function () {
        var y = window.scrollY;
        header.classList.toggle('is-scrolled', y > 8);
        var hide = mobile.matches && y > 140 && y > lastY + 4 && !document.body.classList.contains('nav-open');
        var show = !mobile.matches || y < lastY - 4 || y <= 140;
        if (hide) document.body.classList.add('header-hidden');
        else if (show) document.body.classList.remove('header-hidden');
        lastY = y; ticking = false;
      };
      onScroll();
      window.addEventListener('scroll', function () { if (!ticking) { ticking = true; window.requestAnimationFrame(onScroll); } }, { passive: true });
      header.addEventListener('focusin', function () { document.body.classList.remove('header-hidden'); });
    }
    if (!toggle || !nav) return;
    var backdrop = document.createElement('div');
    backdrop.className = 'nav-backdrop';
    document.body.appendChild(backdrop);
    function setOpen(open) {
      nav.classList.toggle('is-open', open);
      document.body.classList.toggle('nav-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
    }
    toggle.addEventListener('click', function () { setOpen(!nav.classList.contains('is-open')); });
    backdrop.addEventListener('click', function () { setOpen(false); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && nav.classList.contains('is-open')) setOpen(false); });
    window.matchMedia('(min-width: 961px)').addEventListener('change', function (e) { if (e.matches) setOpen(false); });
  }

  /* ---------- apparition au défilement ---------- */
  var observer = null;
  WB.observe = function (root) {
    var nodes = $$('[data-reveal]:not(.is-visible)', root || document);
    if (!('IntersectionObserver' in window)) { nodes.forEach(function (n) { n.classList.add('is-visible'); }); return; }
    if (!observer) {
      observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); }
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    }
    nodes.forEach(function (n) { observer.observe(n); });
  };

  /* ---------- toast ---------- */
  var toastTimer = null;
  WB.toast = function (msg) {
    var el = $('.toast');
    if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-visible'); }, 2400);
  };

  /* ---------- catalogue ---------- */
  var cataloguePromise = null;
  WB.catalogue = function () {
    if (!cataloguePromise) {
      cataloguePromise = fetch(DATA_URL).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (data) {
        data.allProducts = (data.products || []).filter(function (p) { return !p.hidden && p.price != null; });
        data.products = data.allProducts.filter(function (p) { return p.status !== 'unavailable'; });
        data.categories = data.categories || [];
        data.shop = data.shop || {};
        data.byId = {};
        data.allProducts.forEach(function (p) { data.byId[String(p.listing_id)] = p; });
        data.catBySlug = {};
        data.categories.forEach(function (c) { data.catBySlug[c.slug] = c; });
        data.countBySlug = {};
        data.products.forEach(function (p) { data.countBySlug[p.category] = (data.countBySlug[p.category] || 0) + 1; });
        return data;
      });
    }
    return cataloguePromise;
  };

  WB.badges = function (p) {
    var b = [];
    if (p.sold_out) b.push(['Épuisé', 'badge--alert']);
    else if (p.shopify_id) { if (p.stock === 1) b.push(['Dernier exemplaire', 'badge--alert']); }
    else if (p.quantity === 1) b.push(['Dernier exemplaire', 'badge--alert']);
    if (p.free_shipping) b.push(['Livraison offerte', 'badge--wood']);
    if (p.category === 'personnalise' || p.customizable) b.push(['Sur mesure', '']);
    return b;
  };

  function srcset(u) {
    return WB.imgSize(u, '300x300') + ' 300w, ' + WB.imgSize(u, '600x600') + ' 600w, ' + WB.imgSize(u, '800x800') + ' 800w';
  }

  /* Bois de la création (paulownia, pin, tilleul) d'après data.woods, écrit par scripts/build.py ; null si inconnu */
  var WOOD_KEY_RE = /^[a-z][a-z-]{1,30}$/;                     // même règle que WOOD_KEY_RE (scripts/build.py)
  WB.wood = function (p, data) {
    var woods = (data && data.woods) || {};
    var key = p && p.wood;
    return typeof key === 'string' && WOOD_KEY_RE.test(key) && Object.prototype.hasOwnProperty.call(woods, key) ? woods[key] : null;
  };
  WB.woodPage = function (w) { return w && /^\/journal\/[a-z0-9-]+$/.test(w.page || '') ? w.page : ''; };
  WB.woodTag = function (p, data) {
    var w = WB.wood(p, data);
    return w ? '<span class="wood-tag wood-tag--' + esc(p.wood) + '">' + ICON_RINGS + esc(w.label) + '</span>' : '';
  };

  /* Article vendu avec un bouton Shopify sur sa page création */
  WB.isShopify = function (p) { return !!(p && p.shopify_id && /^\d{6,20}$/.test(String(p.shopify_id)) && p.status !== 'unavailable'); };

  WB.pageUrl = function (p) { return /^[a-z0-9][a-z0-9-]{0,80}$/.test(p.slug || '') ? '/creations/' + p.slug + '/' : '/produits#p=' + esc(String(p.listing_id)); };

  /* ---------- stock et prix Shopify en direct sur les cartes ---------- */
  WB.shopifyLive = {};
  WB.withLive = function (p) {
    if (!p || !p.shopify_id) return p;
    var live = WB.shopifyLive[String(p.shopify_id)];
    var q = Object.assign({}, p);
    /* « Dernier exemplaire » uniquement d'après une lecture du stock en direct, jamais d'après la publication */
    q.stock = live && live.stockKnown ? live.stock : (p.sold_out ? 0 : null);
    if (!live) return q;
    q.price = live.price;
    q.sold_out = live.soldOut;
    if (live.soldOut) q.stock = 0;
    return q;
  };
  function updateShopifyCard(card) {
    var live = WB.shopifyLive[card.getAttribute('data-shopify-id')];
    if (!live) return;
    var price = card.querySelector('.product-card__price');
    if (price) price.textContent = WB.price(live.price, 'EUR');
    var actions = card.querySelector('.product-card__actions');
    var last = actions && actions.lastElementChild;
    var link = card.querySelector('.product-card__link');
    if (last && live.soldOut && !last.classList.contains('btn--disabled')) {
      var off = document.createElement('span');
      off.className = 'btn btn--secondary btn--sm btn--disabled';
      off.setAttribute('aria-disabled', 'true');
      off.textContent = 'Épuisé';
      actions.replaceChild(off, last);
    } else if (last && !live.soldOut && last.classList.contains('btn--disabled') && link) {
      var buy = document.createElement('a');
      buy.className = 'btn btn--primary btn--sm';
      buy.href = link.getAttribute('href');
      buy.textContent = 'Acheter';
      actions.replaceChild(buy, last);
    }
    var media = card.querySelector('.product-card__media');
    var wrap = card.querySelector('.product-card__badges');
    var current = wrap ? Array.prototype.filter.call(wrap.children, function (b) { return /Épuisé|Dernier exemplaire/.test(b.textContent); }) : [];
    if (live.soldOut) {
      current.forEach(function (b) { b.remove(); });
      if (!wrap && media) { wrap = document.createElement('span'); wrap.className = 'product-card__badges'; media.appendChild(wrap); }
      if (wrap) {
        var badge = document.createElement('span');
        badge.className = 'badge badge--alert';
        badge.textContent = 'Épuisé';
        wrap.insertBefore(badge, wrap.firstChild);
      }
    } else {
      /* « Dernier exemplaire » : seulement si le stock a été lu en direct, sinon l'état publié est conservé */
      current.forEach(function (b) { if (/Épuisé/.test(b.textContent) || (live.stockKnown && live.stock !== 1)) b.remove(); });
      var hasLast = wrap && Array.prototype.some.call(wrap.children, function (b) { return /Dernier exemplaire/.test(b.textContent); });
      if (live.stockKnown && live.stock === 1 && !hasLast) {
        if (!wrap && media) { wrap = document.createElement('span'); wrap.className = 'product-card__badges'; media.appendChild(wrap); }
        if (wrap) {
          var lastBadge = document.createElement('span');
          lastBadge.className = 'badge badge--alert';
          lastBadge.textContent = 'Dernier exemplaire';
          wrap.insertBefore(lastBadge, wrap.firstChild);
        }
      }
    }
  }

  /* Stock réel avec le jeton public : un panier test demande 2 exemplaires de chaque variante et Shopify n'accepte
     que la quantité disponible (1 = dernier exemplaire). Rien n'est réservé ni commandé, aucun stockage local. */
  var VARIANT_GID_RE = /^gid:\/\/shopify\/ProductVariant\/\d{6,20}$/;
  function probeCardStock(api, headers, variantsByProduct) {
    var all = [];
    Object.keys(variantsByProduct).forEach(function (id) { all = all.concat(variantsByProduct[id]); });
    if (!all.length || all.length > 100) return Promise.resolve();
    var mutation = 'mutation($input: CartInput!) { cartCreate(input: $input) { cart { lines(first: 100) { nodes { quantity ' +
      'merchandise { ... on ProductVariant { id } } } } } userErrors { message } } }';
    return window.fetch(api, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({ query: mutation, variables: { input: { lines: all.map(function (v) { return { merchandiseId: v, quantity: 2 }; }) } } })
    }).then(function (r) { return r.json(); }).then(function (res) {
      var cc = ((res || {}).data || {}).cartCreate;
      if ((res && res.errors && res.errors.length) || !cc || !cc.cart || (cc.userErrors && cc.userErrors.length)) return;
      var got = {};
      ((cc.cart.lines || {}).nodes || []).forEach(function (l) {
        var vid = l && l.merchandise && l.merchandise.id;
        if (vid && typeof l.quantity === 'number') got[vid] = (got[vid] || 0) + l.quantity;
      });
      Object.keys(variantsByProduct).forEach(function (id) {
        var vids = variantsByProduct[id];
        var live = WB.shopifyLive[id];
        if (!live || live.soldOut || !vids.every(function (v) { return Object.prototype.hasOwnProperty.call(got, v); })) return;
        var total = vids.reduce(function (a, v) { return a + got[v]; }, 0);
        live.stockKnown = true;
        live.stock = total === 1 ? 1 : null;
      });
      $$('.product-card[data-shopify-id]').forEach(updateShopifyCard);
      refreshQuickviewBadge();
    });
  }

  /* Aperçu rapide déjà ouvert : badge de la photo mis à jour après la lecture en direct (photo et focus conservés) */
  function refreshQuickviewBadge() {
    if (!dialog || !dialog.open || !current || !current.shopify_id) return;
    WB.catalogue().then(function (data) {
      var p = data.byId[String(current.listing_id)];
      var main = $('.modal__main', dialog);
      if (!p || !main) return;
      var q = WB.withLive(p);
      if (q.sold_out !== current.sold_out || q.price !== current.price) {
        /* disponibilité ou prix changés : boutons, prix et mention redessinés (photo affichée conservée) */
        var idx = currentIndex;
        WB.openProduct(p, data);
        if (idx) showImage(idx);
        return;
      }
      current = q;
      var b = WB.badges(q);
      var el = $('.badge', main);
      if (!b.length) { if (el) el.remove(); return; }
      if (!el) { el = document.createElement('span'); main.insertBefore(el, $('.modal__nav', main)); }
      el.className = 'badge ' + b[0][1];
      el.textContent = b[0][0];
    }).catch(function () {});
  }
  function refreshShopifyCards() {
    if (!$('.product-card[data-shopify-id]') || !window.fetch) return;
    WB.catalogue().then(function (data) {
      var sh = (data.shop || {}).shopify || {};
      if (!/^[a-z0-9-]+\.myshopify\.com$/.test(sh.domain || '') || !/^[a-f0-9]{32}$/.test(sh.storefront_token || '')) return null;
      var ids = [];
      data.allProducts.forEach(function (p) { if (p.shopify_id && /^\d{6,20}$/.test(String(p.shopify_id))) ids.push(String(p.shopify_id)); });
      if (!ids.length) return null;
      var query = '{ nodes(ids: [' + ids.map(function (id) { return '"gid://shopify/Product/' + id + '"'; }).join(',') + ']) { ... on Product { id availableForSale priceRange { minVariantPrice { amount } } variants(first: 20) { nodes { id availableForSale } } } } }';
      var api = 'https://' + sh.domain + '/api/2025-01/graphql.json';
      var headers = { 'Content-Type': 'application/json', 'X-Shopify-Storefront-Access-Token': sh.storefront_token };
      return window.fetch(api, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({ query: query })
      }).then(function (r) { return r.json(); }).then(function (res) {
        var toProbe = {};
        (((res || {}).data || {}).nodes || []).forEach(function (n) {
          if (!n || !n.id) return;
          var amount = parseFloat(n.priceRange && n.priceRange.minVariantPrice && n.priceRange.minVariantPrice.amount);
          if (!(amount > 0)) return;
          var id = n.id.split('/').pop();
          WB.shopifyLive[id] = { soldOut: !n.availableForSale, price: amount };
          var vids = ((n.variants && n.variants.nodes) || []).filter(function (v) { return v && v.availableForSale; }).map(function (v) { return v.id; });
          if (n.availableForSale && vids.length && vids.every(function (v) { return VARIANT_GID_RE.test(v || ''); })) toProbe[id] = vids;
        });
        $$('.product-card[data-shopify-id]').forEach(updateShopifyCard);
        refreshQuickviewBadge();
        return probeCardStock(api, headers, toProbe);
      });
    }).catch(function () { /* hors ligne : cartes telles que publiées */ });
  }
  WB.refreshShopifyCards = refreshShopifyCards;

  WB.productCard = function (p, data, opts) {
    opts = opts || {};
    p = WB.withLive(p);
    var cat = data.catBySlug[p.category];
    var img0 = p.images && p.images[0];
    var img1 = p.images && p.images[1];
    var sizes = opts.sizes || '(max-width: 640px) 50vw, (max-width: 1100px) 33vw, 300px';
    var badges = WB.badges(p).map(function (b) { return '<span class="badge ' + b[1] + '">' + esc(b[0]) + '</span>'; }).join('');
    var title = esc(p.short_title || p.title);
    var url = esc(WB.pageUrl(p));
    var wood = WB.woodTag(p, data);
    return '' +
      '<article class="product-card" data-id="' + esc(String(p.listing_id)) + '" data-category="' + esc(p.category) + '"' + (wood ? ' data-wood="' + esc(p.wood) + '"' : '') + (p.shopify_id && /^\d{6,20}$/.test(String(p.shopify_id)) ? ' data-shopify-id="' + esc(String(p.shopify_id)) + '"' : '') + (opts.reveal ? ' data-reveal' : '') + '>' +
        '<div class="product-card__media">' +
          '<a class="product-card__link" href="' + url + '">' +
            (img0 ? '<img class="product-card__img" src="' + esc(WB.imgSize(img0, '600x600')) + '" srcset="' + esc(srcset(img0)) + '" sizes="' + esc(sizes) + '" alt="' + title + '" width="600" height="600" loading="' + (opts.eager ? 'eager' : 'lazy') + '" decoding="async">' : '') +
            (img1 ? '<img class="product-card__img product-card__img--alt" src="' + esc(WB.imgSize(img1, '600x600')) + '" alt="" width="600" height="600" loading="lazy" decoding="async" aria-hidden="true">' : '') +
          '</a>' +
          (badges ? '<span class="product-card__badges">' + badges + '</span>' : '') +
          '<button type="button" class="product-card__quick btn btn--light btn--sm" data-quickview="' + esc(String(p.listing_id)) + '">Aperçu rapide</button>' +
        '</div>' +
        '<div class="product-card__body">' +
          (cat && opts.showCategory !== false ? '<span class="product-card__cat">' + esc(cat.name) + '</span>' : '') +
          '<h3 class="product-card__title"><a href="' + url + '">' + title + '</a></h3>' +
          (wood ? '<p class="product-card__wood">' + wood + '</p>' : '') +
          '<p class="product-card__price">' + esc(WB.price(p.price, p.currency)) + '</p>' +
        '</div>' +
        '<div class="product-card__actions">' +
          '<a class="btn btn--secondary btn--sm" href="' + url + '">Détails</a>' +
          (WB.isShopify(p) && p.sold_out
            ? '<span class="btn btn--secondary btn--sm btn--disabled" aria-disabled="true">Épuisé</span>'
            : WB.isShopify(p)
            ? '<a class="btn btn--primary btn--sm" href="' + url + '">Acheter</a>'
            : '<a class="btn btn--primary btn--sm" href="' + esc(WB.etsyUrl(p)) + '" target="_blank" rel="noopener">Commander sur Etsy</a>') +
        '</div>' +
      '</article>';
  };

  /* ---------- aperçu rapide ---------- */
  var dialog = null, current = null, currentIndex = 0;

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.className = 'modal';
    dialog.setAttribute('aria-label', 'Aperçu du produit');
    document.body.appendChild(dialog);
    dialog.addEventListener('click', function (e) {
      if (e.target === dialog) closeQuickview();           // clic sur le fond
      var t = e.target.closest('[data-modal-close]'); if (t) closeQuickview();
      var th = e.target.closest('[data-thumb]'); if (th) showImage(parseInt(th.getAttribute('data-thumb'), 10));
      var nav = e.target.closest('[data-dir]'); if (nav) showImage(currentIndex + parseInt(nav.getAttribute('data-dir'), 10));
    });
    dialog.addEventListener('close', function () {
      document.body.style.overflow = '';
      if (/^#p=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    });
    dialog.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') showImage(currentIndex - 1);
      if (e.key === 'ArrowRight') showImage(currentIndex + 1);
    });
    return dialog;
  }

  function showImage(i) {
    if (!current || !current.images || !current.images.length) return;
    var n = current.images.length;
    currentIndex = ((i % n) + n) % n;
    var main = $('.modal__main img', dialog);
    var u = current.images[currentIndex];
    if (main) {
      main.src = WB.imgSize(u, '794xN');
      main.srcset = WB.imgSize(u, '794xN') + ' 794w, ' + WB.imgSize(u, '1588xN') + ' 1588w';
    }
    $$('[data-thumb]', dialog).forEach(function (t, k) { t.classList.toggle('is-active', k === currentIndex); });
  }

  WB.openProduct = function (p, data) {
    p = WB.withLive(p);
    var d = ensureDialog();
    current = p; currentIndex = 0;
    var cat = data.catBySlug[p.category];
    var images = p.images || [];
    var badges = WB.badges(p);
    var wood = WB.wood(p, data);
    var woodPage = WB.woodPage(wood);
    var thumbs = images.length > 1 ? '<div class="modal__thumbs">' + images.map(function (u, k) {
      return '<button type="button" class="modal__thumb' + (k === 0 ? ' is-active' : '') + '" data-thumb="' + k + '" aria-label="Photo ' + (k + 1) + '"><img src="' + esc(WB.imgSize(u, '300x300')) + '" alt="" loading="lazy"></button>';
    }).join('') + '</div>' : '';
    d.innerHTML =
      '<div class="modal__panel">' +
        '<button type="button" class="modal__close" data-modal-close aria-label="Fermer">' + ICON_CLOSE + '</button>' +
        '<div class="modal__gallery">' +
          '<div class="modal__main">' +
            (images[0] ? '<img src="' + esc(WB.imgSize(images[0], '794xN')) + '" srcset="' + esc(WB.imgSize(images[0], '794xN')) + ' 794w, ' + esc(WB.imgSize(images[0], '1588xN')) + ' 1588w" sizes="(max-width: 860px) 100vw, 560px" alt="' + esc(p.short_title || p.title) + '">' : '') +
            (badges.length ? '<span class="badge ' + badges[0][1] + '">' + esc(badges[0][0]) + '</span>' : '') +
            (images.length > 1 ? '<button type="button" class="modal__nav modal__nav--prev" data-dir="-1" aria-label="Photo précédente">' + ICON_PREV + '</button><button type="button" class="modal__nav modal__nav--next" data-dir="1" aria-label="Photo suivante">' + ICON_NEXT + '</button>' : '') +
          '</div>' + thumbs +
        '</div>' +
        '<div class="modal__info">' +
          (cat ? '<span class="modal__cat">' + esc(cat.name) + '</span>' : '') +
          '<h2 class="modal__title">' + esc(p.short_title || p.title) + '</h2>' +
          (wood ? '<p class="modal__wood">' + WB.woodTag(p, data) + (woodPage ? ' <a href="' + esc(woodPage) + '">' + esc(wood.more || 'Découvrir ce bois') + '</a>' : '') + '</p>' : '') +
          '<p class="modal__price">' + esc(WB.price(p.price, p.currency)) + (p.free_shipping ? '<small>Livraison offerte</small>' : '') + '</p>' +
          (p.status === 'unavailable' ? '<p class="notice"><strong>Momentanément indisponible.</strong> <a href="/contact">Contactez-nous</a> pour être prévenu de son retour.</p>' : '') +
          (p.description ? '<p class="modal__desc">' + esc(p.description) + '</p>' : '') +
          (p.details && p.details.length ? '<ul class="modal__details">' + p.details.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') +
          '<div class="modal__actions">' +
            (WB.isShopify(p) && p.sold_out
              ? '<span class="btn btn--secondary btn--lg btn--disabled" aria-disabled="true">Épuisé</span>' +
                '<a class="btn btn--primary btn--lg" href="mailto:contact@woodenbrothers.fr?subject=' + encodeURIComponent('Retour en stock : ' + (p.short_title || p.title)) + '">Être prévenu de son retour</a>'
              : WB.isShopify(p)
              ? (location.pathname.indexOf('/creations/' + p.slug) === 0
                  ? '<button type="button" class="btn btn--primary btn--lg" data-modal-close>Ajouter au panier sur la page</button>'
                  : '<a class="btn btn--primary btn--lg" href="' + esc(WB.pageUrl(p)) + '">Acheter</a>')
              : '<a class="btn btn--primary btn--lg" href="' + esc(WB.etsyUrl(p)) + '" target="_blank" rel="noopener">' + (p.status === 'unavailable' ? 'Voir sur Etsy ' : 'Commander sur Etsy ') + ICON_EXT + '</a>' +
                (p.slug && location.pathname.indexOf('/creations/' + p.slug) !== 0 ? '<a class="btn btn--secondary btn--lg" href="' + esc(WB.pageUrl(p)) + '">Voir la page</a>' : '')) +
          '</div>' +
          (WB.isShopify(p) && p.sold_out
            ? '<p class="modal__note">Épuisé pour le moment : nous en refabriquons régulièrement. <a href="/contact">Contactez-nous</a>.</p>'
            : WB.isShopify(p)
            ? '<p class="modal__note">Paiement sécurisé par Shopify. Livraison en France métropolitaine. <a href="/cgv">CGV</a> · <a href="/contact">Contactez-nous</a>.</p>'
            : '<p class="modal__note">Paiement sécurisé, suivi de commande et protection des achats gérés par Etsy. Une question ? <a href="/contact">Contactez-nous</a>.</p>') +
        '</div>' +
      '</div>';
    if (typeof d.showModal !== 'function') { window.open(WB.etsyUrl(p), '_blank', 'noopener'); return; }
    if (!d.open) d.showModal();
    document.body.style.overflow = 'hidden';
    history.replaceState(null, '', location.pathname + location.search + '#p=' + encodeURIComponent(String(p.listing_id)));
    var closeBtn = $('.modal__close', d); if (closeBtn) closeBtn.focus();
  };

  function closeQuickview() { if (dialog && dialog.open) dialog.close(); }
  WB.closeQuickview = closeQuickview;

  function initQuickview() {
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-quickview]');
      if (!btn) return;
      e.preventDefault();
      var id = btn.getAttribute('data-quickview');
      WB.catalogue().then(function (data) {
        var p = data.byId[id];
        if (p) WB.openProduct(p, data);
      }).catch(function () { window.open(ETSY_SHOP_URL, '_blank', 'noopener'); });
    });
    // Lien profond : /produits#p=123456
    var m = /^#p=(\d+)$/.exec(location.hash);
    if (m) {
      WB.catalogue().then(function (data) {
        var p = data.byId[m[1]];
        if (p) WB.openProduct(p, data);
      }).catch(function () {});
    }
  }

  /* ---------- accueil ---------- */
  function renderHome(data) {
    // Compteurs des collections
    $$('[data-collection-count]').forEach(function (el) {
      var n = data.countBySlug[el.getAttribute('data-collection-count')] || 0;
      el.textContent = n ? WB.plural(n, 'création', 'créations') : 'Bientôt de retour';
    });

    // Sélection de l'atelier : une pièce par collection, à tour de rôle
    var sel = $('#selection-grid');
    if (sel && !sel.querySelector('.product-card')) {
      var max = parseInt(sel.getAttribute('data-max') || '8', 10);
      var buckets = data.categories.map(function (c) {
        return data.products.filter(function (p) { return p.category === c.slug; });
      }).filter(function (b) { return b.length; });
      var picked = [], round = 0;
      while (picked.length < max && buckets.some(function (b) { return b.length > round; })) {
        buckets.forEach(function (b) { if (b[round] && picked.length < max) picked.push(b[round]); });
        round++;
      }
      sel.innerHTML = picked.map(function (p, i) { return WB.productCard(p, data, { reveal: true, eager: i < 4 }); }).join('');
      WB.observe(sel);
    }

    // Articles à la une (sur mesure)
    var feat = $('#featured-grid');
    if (feat && !feat.querySelector('.product-card')) {
      var list = data.products.filter(function (p) { return p.featured; }).slice(0, 2);
      if (!list.length) list = data.products.filter(function (p) { return p.category === 'personnalise'; }).slice(0, 2);
      if (list.length) {
        feat.innerHTML = list.map(function (p) { return WB.productCard(p, data, { showCategory: false, sizes: '(max-width: 480px) 90vw, 260px' }); }).join('');
      } else {
        feat.remove();
      }
    }

    // Avis Etsy (si la synchronisation les a récupérés)
    var rv = $('[data-shop-reviews]');
    if (rv && !rv.children.length && data.shop.review_count && data.shop.review_average) {
      rv.innerHTML = '<strong>' + esc(String(Math.round(data.shop.review_average * 10) / 10).replace('.', ',')) + '/5</strong> · ' + WB.plural(data.shop.review_count, 'avis client', 'avis clients') + ' sur Etsy';
      rv.hidden = false;
    }
  }

  /* ---------- galerie (page création) ---------- */
  function initGallery() {
    $$('[data-gallery]').forEach(function (g) {
      var images;
      try { images = JSON.parse(g.getAttribute('data-images') || '[]'); } catch (e) { images = []; }
      var main = $('.gallery__img', g);
      if (!main || images.length < 2) return;
      var index = 0;
      function show(i) {
        index = ((i % images.length) + images.length) % images.length;
        main.src = WB.imgSize(images[index], '794xN');
        main.srcset = WB.imgSize(images[index], '794xN') + ' 794w, ' + WB.imgSize(images[index], '1588xN') + ' 1588w';
        $$('.gallery__thumb', g).forEach(function (t, k) { t.classList.toggle('is-active', k === index); });
      }
      g.addEventListener('click', function (e) {
        var t = e.target.closest('.gallery__thumb'); if (t) show(parseInt(t.getAttribute('data-index'), 10));
        var n = e.target.closest('[data-dir]'); if (n) show(index + parseInt(n.getAttribute('data-dir'), 10));
      });
      main.addEventListener('click', function () { show(index + 1); });
      main.style.cursor = 'pointer';
    });
  }

  /* ---------- copier dans le presse-papiers ---------- */
  function initCopy() {
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-copy]');
      if (!b) return;
      var value = b.getAttribute('data-copy');
      var done = function () { WB.toast('Adresse copiée !'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(value).then(done, function () { window.prompt('Copiez l\'adresse :', value); });
      else window.prompt('Copiez l\'adresse :', value);
    });
  }

  /* ---------- démarrage ---------- */
  document.addEventListener('DOMContentLoaded', function () {
    initHeader();
    initQuickview();
    initCopy();
    initGallery();
    WB.observe();
    refreshShopifyCards();
    $$('[data-year]').forEach(function (el) { el.textContent = String(new Date().getFullYear()); });

    if (document.body.hasAttribute('data-page-home')) {
      WB.catalogue().then(renderHome).catch(function (err) {
        console.error('Catalogue indisponible :', err);
        var sel = $('#selection-grid');
        if (sel) sel.innerHTML = '<p class="empty-state">Le catalogue est momentanément indisponible. <a href="' + ETSY_SHOP_URL + '" target="_blank" rel="noopener">Voir la boutique sur Etsy</a>.</p>';
      });
    }
  });
})();
