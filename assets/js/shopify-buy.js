/* =====================================================================
   Wooden Brothers — boutons d'achat Shopify (pages création)
   Le panier et le paiement sont gérés par Shopify (paiement sur la page
   sécurisée de Shopify). Le site ne dépose aucun cookie : les cookies de
   statistiques que le script Shopify tente d'écrire (_shopify_y, _shopify_s…)
   sont ignorés, et ses envois de statistiques sont bloqués par la CSP.
   Le panier est mémorisé dans le navigateur (stockage local), ce qui est
   strictement nécessaire au service demandé.
   Créations sur mesure : le formulaire de la page ajoute l'article au panier
   avec la personnalisation attachée à la ligne (propriétés de ligne Shopify),
   visible dans la commande, sous le produit.
   ===================================================================== */
(function () {
  'use strict';

  var nodes = Array.prototype.slice.call(document.querySelectorAll('[data-shopify-product]'));
  if (!nodes.length) return;

  var SDK_URL = 'https://sdks.shopifycdn.com/buy-button/latest/buy-button-storefront.min.js';
  var DOMAIN_RE = /^[a-z0-9-]+\.myshopify\.com$/;
  var TOKEN_RE = /^[a-f0-9]{32}$/;
  var ID_RE = /^\d{6,20}$/;
  var VARIANT_GID_RE = /^gid:\/\/shopify\/ProductVariant\/\d{6,20}$/;
  var STOCK_PROBE = 2;                                   /* panier test : 1 accepté sur 2 demandés = dernier exemplaire */
  var LAST_ITEM_TEXT = 'Plus qu’un seul exemplaire en stock';

  var domain = nodes[0].getAttribute('data-shopify-domain') || '';
  var token = nodes[0].getAttribute('data-shopify-token') || '';
  if (!DOMAIN_RE.test(domain) || !TOKEN_RE.test(token)) return;
  var inventoryToken = nodes[0].getAttribute('data-shopify-inventory-token') || '';
  if (!TOKEN_RE.test(inventoryToken)) inventoryToken = '';

  /* Aucun cookie sur woodenbrothers.fr : les écritures de cookies sont ignorées sur ces pages. */
  try {
    var cookieDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    if (cookieDesc && cookieDesc.get) {
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get: function () { return cookieDesc.get.call(document); },
        set: function () { /* ignoré */ }
      });
    }
  } catch (e) { /* navigateur ancien : sans effet */ }

  var GREEN = '#2F5B37';
  var GREEN_DARK = '#1B3A23';
  var FONT = '"DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  var button = {
    'font-family': FONT,
    'font-size': '16px',
    'font-weight': '600',
    'padding-top': '16px',
    'padding-bottom': '16px',
    'background-color': GREEN,
    'border-radius': '19px',
    ':hover': { 'background-color': GREEN_DARK },
    ':focus': { 'background-color': GREEN_DARK }
  };
  var MONEY = encodeURIComponent('{{amount_with_comma_separator}} €');

  var OPTIONS = {
    product: {
      iframe: true,
      buttonDestination: 'cart',
      styles: {
        product: { 'text-align': 'left', '@media (min-width: 601px)': { 'max-width': '100%', 'margin-left': '0', 'margin-bottom': '0' } },
        buttonWrapper: { 'margin-top': '0' },
        button: button
      },
      contents: { img: false, title: false, price: false },
      text: { button: 'Ajouter au panier', outOfStock: 'Épuisé', unavailable: 'Indisponible' }
    },
    modalProduct: {
      contents: { img: false, imgWithCarousel: true, button: false, buttonWithQuantity: true },
      styles: {
        product: { '@media (min-width: 601px)': { 'max-width': '100%', 'margin-left': '0px', 'margin-bottom': '0px' } },
        button: button
      },
      text: { button: 'Ajouter au panier', outOfStock: 'Épuisé', unavailable: 'Indisponible' }
    },
    cart: {
      styles: { button: button },
      text: {
        title: 'Votre panier',
        empty: 'Votre panier est vide.',
        button: 'Commander',
        total: 'Sous-total',
        notice: 'Frais de livraison calculés à l’étape suivante.',
        closeAccessibilityLabel: 'Fermer le panier'
      }
    },
    lineItem: {
      text: {
        quantityInputAccessibilityLabel: 'Quantité',
        quantityDecrementAccessibilityLabel: 'Retirer un exemplaire',
        quantityIncrementAccessibilityLabel: 'Ajouter un exemplaire'
      }
    },
    toggle: {
      styles: {
        toggle: { 'background-color': GREEN, ':hover': { 'background-color': GREEN_DARK }, ':focus': { 'background-color': GREEN_DARK } }
      },
      text: { title: 'panier', iframeAccessibilityLabel: 'Ouvrir le panier' }
    }
  };

  /* Repli sur Etsy (épuisé ou prix nul sur Shopify, ou Shopify injoignable) : prix et mentions Etsy */
  function useEtsy(node) {
    node.classList.remove('is-soldout');
    node.classList.add('is-etsy');
    setStockLabel(node, '');
    setStockBadge(node, '');
    var info = node.closest('.product-info');
    if (!info) return;
    info.classList.remove('is-soldout-info');
    info.classList.add('is-etsy-fallback');
    var price = info.querySelector('.product-info__price');
    var etsyPrice = node.getAttribute('data-etsy-price');
    if (price && etsyPrice) {
      price.textContent = etsyPrice + ' ';
      var small = document.createElement('small');
      small.textContent = node.getAttribute('data-etsy-shipping') || '';
      price.appendChild(small);
    }
  }

  /* Libellé de stock sous le prix : « Épuisé pour le moment » / « Plus qu'un seul exemplaire en stock » */
  function setStockLabel(node, text) {
    var info = node.closest('.product-info');
    var label = info && info.querySelector('[data-stock-label]');
    if (!label) return;
    label.textContent = text || '';
    label.classList.toggle('is-empty', !text);
    label.classList.toggle('is-last', text === LAST_ITEM_TEXT);
  }

  /* Badge de stock sur la photo (à droite) */
  function setStockBadge(node, text) {
    var badge = document.querySelector('[data-stock-badge]');
    if (!badge) return;
    badge.textContent = text || '';
    badge.classList.toggle('is-empty', !text);
  }

  function setSoldOut(node, soldOut) {
    node.classList.toggle('is-soldout', soldOut);
    var info = node.closest('.product-info');
    if (info) info.classList.toggle('is-soldout-info', soldOut);
    var label = info && info.querySelector('[data-stock-label]');
    var badge = document.querySelector('[data-stock-badge]');
    if (soldOut) {
      setStockLabel(node, 'Épuisé pour le moment');
      setStockBadge(node, 'Épuisé');
    } else {
      if (label && /Épuisé/.test(label.textContent || '')) setStockLabel(node, '');
      if (badge && /Épuisé/.test(badge.textContent || '')) setStockBadge(node, '');
    }
  }

  function storefront(query, variables, accessToken) {
    return window.fetch('https://' + domain + '/api/2025-01/graphql.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Storefront-Access-Token': accessToken || token },
      body: JSON.stringify({ query: query, variables: variables || {} })
    }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  /* Identifiant de variante fourni par le SDK (gid, encodé en base64 par certaines versions) */
  function variantGid(v) {
    var id = String((v && v.id) || '');
    if (id.indexOf('gid://') !== 0) { try { id = window.atob(id); } catch (e) { return ''; } }
    return VARIANT_GID_RE.test(id) ? id : '';
  }

  /* Stock réel avec le jeton public : un panier test demande STOCK_PROBE exemplaires de chaque variante et
     Shopify n'accepte que la quantité disponible. Rien n'est réservé ni commandé, aucun stockage local.
     Renvoie le total accepté (1 = dernier exemplaire ; STOCK_PROBE ou plus = au moins 2 ou stock non suivi) ou null. */
  function probeStock(variantIds) {
    var mutation = 'mutation($input: CartInput!) { cartCreate(input: $input) { cart { lines(first: 100) { nodes { quantity ' +
      'merchandise { ... on ProductVariant { id } } } } } userErrors { message } } }';
    var lines = variantIds.map(function (v) { return { merchandiseId: v, quantity: STOCK_PROBE }; });
    return storefront(mutation, { input: { lines: lines } }).then(function (res) {
      var cc = ((res || {}).data || {}).cartCreate;
      if ((res && res.errors && res.errors.length) || !cc || !cc.cart || (cc.userErrors && cc.userErrors.length)) return null;
      var got = {};
      ((cc.cart.lines || {}).nodes || []).forEach(function (l) {
        var vid = l && l.merchandise && l.merchandise.id;
        if (vid && typeof l.quantity === 'number') got[vid] = (got[vid] || 0) + l.quantity;
      });
      if (!variantIds.every(function (v) { return Object.prototype.hasOwnProperty.call(got, v); })) return null;
      return variantIds.reduce(function (a, v) { return a + got[v]; }, 0);
    });
  }

  /* Quantité en stock : jeton d'inventaire s'il est fourni, sinon panier test avec le jeton public */
  function liveStock(id, product) {
    if (!window.fetch) return Promise.resolve(null);
    var exact = !inventoryToken ? Promise.resolve(null) : storefront(
      '{ product(id: "gid://shopify/Product/' + id + '") { variants(first: 20) { nodes { availableForSale quantityAvailable } } } }', null, inventoryToken
    ).then(function (res) {
      var nodes = (((res || {}).data || {}).product || {}).variants;
      var counts = ((nodes && nodes.nodes) || []).filter(function (v) { return v && v.availableForSale; }).map(function (v) { return v.quantityAvailable; });
      if (!counts.length || counts.some(function (c) { return typeof c !== 'number'; })) return null;
      return counts.reduce(function (a, b) { return a + b; }, 0);
    }).catch(function () { return null; });
    return exact.then(function (qty) {
      if (qty !== null) return qty;
      var ids = (product.variants || []).filter(function (v) { return v && v.available !== false; }).map(variantGid);
      if (!ids.length || ids.some(function (v) { return !v; })) return null;
      return probeStock(ids);
    }).catch(function () { return null; });
  }

  function sellableVariant(product) {
    return (product.variants || []).filter(function (v) {
      var amount = parseFloat(v && v.price && (v.price.amount != null ? v.price.amount : v.price));
      return v && v.available !== false && amount > 0;
    })[0] || null;
  }

  /* Création sur mesure : ajout au panier Shopify avec la personnalisation attachée à la ligne */
  function setupCustom(node, client, ui, variant) {
    var form = node.querySelector('[data-perso-form]');
    if (!form) { useEtsy(node); return; }
    var error = form.querySelector('.perso-form__error');
    var done = form.querySelector('.perso-form__done');
    var submit = form.querySelector('.perso-form__submit');
    var main = form.querySelector('[name="main"]');
    form.hidden = false;
    node.classList.add('is-ready');

    main.addEventListener('input', function () { error.hidden = true; main.removeAttribute('aria-invalid'); done.hidden = true; });
    function cart() { return ((ui.components && ui.components.cart) || [])[0] || null; }
    Promise.resolve(ui.createCart({ moneyFormat: MONEY, options: OPTIONS })).catch(function () {});

    function render(c, checkout) {
      c.model = checkout;
      if (typeof c.updateCache === 'function') c.updateCache(checkout.lineItems);
      c.view.render();
      (c.toggles || []).forEach(function (t) { t.view.render(); });
      if (typeof c.open === 'function') c.open();
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var value = (main.value || '').trim();
      if (!value) { error.hidden = false; main.setAttribute('aria-invalid', 'true'); main.focus(); return; }
      error.hidden = true; main.removeAttribute('aria-invalid');
      var attrs = [];
      Array.prototype.forEach.call(form.querySelectorAll('[data-attr]'), function (el) {
        var v = (el.value || '').trim();
        if (v) attrs.push({ key: el.getAttribute('data-attr'), value: v.slice(0, 300) });
      });
      /* Le SDK attend « customAttributes » pour un ajout à un panier existant, « attributes » à la création */
      var addItem = { variantId: variant.id, quantity: 1, customAttributes: attrs };
      var newItem = { variantId: variant.id, quantity: 1, attributes: attrs };
      submit.disabled = true;
      var c = cart();
      var request;
      if (c && c.view && typeof c.view.render === 'function') {
        request = c.model
          ? client.checkout.addLineItems(c.model.id, [addItem]).then(function (checkout) { render(c, checkout); })
          : client.checkout.create({ lineItems: [newItem] }).then(function (checkout) {
              try { if (c.localStorageCheckoutKey) localStorage.setItem(c.localStorageCheckoutKey, checkout.id); } catch (err) { /* stockage indisponible */ }
              render(c, checkout);
            });
      } else {
        /* Panier indisponible : paiement direct de cet article, personnalisation comprise */
        request = client.checkout.create({ lineItems: [newItem] }).then(function (checkout) {
          window.location.href = checkout.webUrl || checkout.checkoutUrl;
        });
      }
      request.then(function () {
        done.textContent = 'Ajouté au panier : ' + attrs.map(function (a) { return a.value; }).join(' · ');
        done.hidden = false;
        form.reset();
      }).catch(function (err) {
        if (window.console) console.warn('[shopify-buy] ajout impossible :', err);
        error.textContent = 'L’ajout au panier a échoué. Réessayez, ou écrivez-nous à contact@woodenbrothers.fr.';
        error.hidden = false;
      }).then(function () { submit.disabled = false; });
    });
  }

  /* SDK Shopify non chargé (bloqué, panne) : lien, prix et mentions Etsy ; un article publié épuisé le reste */
  function fallbackAll() {
    nodes.forEach(function (n) {
      if (!n.classList.contains('is-soldout') && !n.classList.contains('is-ready') && !n.classList.contains('is-etsy')) useEtsy(n);
    });
  }

  function init() {
    if (!window.ShopifyBuy || !window.ShopifyBuy.UI) { fallbackAll(); return; }
    var client = window.ShopifyBuy.buildClient({ domain: domain, storefrontAccessToken: token });
    window.ShopifyBuy.UI.onReady(client).then(function (ui) {
      nodes.forEach(function (node) {
        var id = node.getAttribute('data-shopify-product') || '';
        if (!ID_RE.test(id)) return;
        var mount = null;
        var builtSoldOut = node.classList.contains('is-soldout');
        /* Stock vérifié auprès de Shopify avant d'afficher le bouton : un article épuisé depuis la dernière
           mise à jour du site garde le lien Etsy au lieu d'un bouton « Épuisé ». */
        client.product.fetch('gid://shopify/Product/' + id).then(function (product) {
          if (!product) { useEtsy(node); return null; }                  /* produit retiré de Shopify : lien Etsy */
          var priced = (product.variants || []).some(function (v) {
            return parseFloat(v && v.price && (v.price.amount != null ? v.price.amount : v.price)) > 0;
          });
          if (!priced) { useEtsy(node); return null; }                     /* prix nul : erreur de saisie, lien Etsy */
          var variant = sellableVariant(product);
          if (product.availableForSale === false || !variant) { setSoldOut(node, true); return null; }
          setSoldOut(node, false);
          liveStock(id, product).then(function (qty) {
            if (qty === null || node.classList.contains('is-soldout') || node.classList.contains('is-etsy')) return;
            setStockLabel(node, qty === 1 ? LAST_ITEM_TEXT : '');
            setStockBadge(node, qty === 1 ? 'Dernier exemplaire' : '');
          });
          if (node.hasAttribute('data-shopify-custom')) { setupCustom(node, client, ui, variant); return null; }
          mount = document.createElement('div');
          mount.className = 'shopify-buy__mount';
          node.appendChild(mount);
          return Promise.resolve(ui.createComponent('product', { id: id, node: mount, moneyFormat: MONEY, options: OPTIONS }))
            .then(function () { node.classList.add('is-ready'); });
        }).catch(function (err) {
          if (window.console) console.warn('[shopify-buy] bouton indisponible :', err);
          if (mount) mount.remove();
          /* Shopify injoignable : un article affiché épuisé le reste (une panne n'est pas un retour en stock) */
          if (builtSoldOut) return;
          useEtsy(node);
        });
      });
    }).catch(fallbackAll);                                  /* Shopify indisponible : lien Etsy */
  }

  var script = document.createElement('script');
  script.src = SDK_URL;
  script.async = true;
  script.onload = init;
  script.onerror = fallbackAll;
  document.head.appendChild(script);
})();
